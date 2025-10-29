const fs = require('fs-extra');
const path = require('path');
const ProgressBar = require('progress');

class MediaDownloader {
  constructor(downloadDir = './exports/media') {
    this.downloadDir = downloadDir;
  }

  async initializeDownloadDir(channelName) {
    const channelDir = path.join(this.downloadDir, this.sanitizeFilename(channelName));
    await fs.ensureDir(channelDir);
    console.log(`📁 Media download directory: ${channelDir}`);
    return channelDir;
  }

  sanitizeFilename(name) {
    return name.replace(/[^a-zA-Z0-9\u0600-\u06FF\u0900-\u097F\-_]/g, '_');
  }

  async downloadMediaForMessages(client, messages, channelName, options = {}) {
    const {
      concurrentDownloads = 1,
      skipExisting = true
    } = options;

    const channelDir = await this.initializeDownloadDir(channelName);
    
    // Filter messages that have downloadable media (audio, video, documents only)
    const mediaMessages = messages.filter(msg => 
      msg.media && 
      msg.media.downloadable !== false && // Only downloadable media
      msg._raw // Ensure we have the raw message for download
    );

    console.log(`\n📥 Found ${mediaMessages.length} downloadable media files (audio/video/documents)`);
    
    // Count filtered media
    const filteredMedia = messages.filter(msg => 
      msg.media && 
      msg.media.skipped
    ).length;
    
    if (filteredMedia > 0) {
      console.log(`🚫 Filtered out ${filteredMedia} media files (stickers, GIFs, photos, etc.)`);
    }

    if (mediaMessages.length === 0) {
      console.log('ℹ️ No downloadable media files found');
      return {
        total: 0,
        downloaded: 0,
        skipped: 0,
        failed: 0,
        filtered: filteredMedia,
        files: []
      };
    }

    const results = {
      total: mediaMessages.length,
      downloaded: 0,
      skipped: 0,
      failed: 0,
      filtered: filteredMedia,
      files: []
    };

    // Create progress bar
    const bar = new ProgressBar('Downloading media [:bar] :percent :etas', {
      complete: '=',
      incomplete: ' ',
      width: 40,
      total: mediaMessages.length
    });

    // Download with concurrency control
    for (let i = 0; i < mediaMessages.length; i += concurrentDownloads) {
      const batch = mediaMessages.slice(i, i + concurrentDownloads);
      const batchPromises = batch.map(async (msg) => {
        try {
          const result = await client.downloadMedia(msg._raw, channelDir);

          if (result.status === 'downloaded') {
            results.downloaded++;
            results.files.push(result);
            
            // Update message with download info
            if (msg.media) {
              msg.media.downloaded = true;
              msg.media.filename = result.filename;
              msg.media.filepath = result.filepath;
              msg.media.downloadedAt = new Date().toISOString();
              msg.media.downloadSize = result.size;
            }
            
            console.log(`✅ Downloaded: ${result.filename} (${this.formatFileSize(result.size)})`);
          } else if (result.status === 'exists') {
            results.skipped++;
            console.log(`⏭️ Skipped (exists): ${result.filename}`);
          } else {
            results.failed++;
            console.log(`❌ Failed: ${result.filename} - ${result.error}`);
          }

          bar.tick();
          return result;

        } catch (error) {
          console.error(`❌ Failed to download media for message ${msg.id}:`, error.message);
          results.failed++;
          bar.tick();
          return { error: error.message, status: 'failed' };
        }
      });

      await Promise.all(batchPromises);
      
      // Rate limiting between batches
      if (i + concurrentDownloads < mediaMessages.length) {
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }

    console.log(`\n📊 Media Download Summary for ${channelName}:`);
    console.log(`   ✅ Downloaded: ${results.downloaded}`);
    console.log(`   ⏭️  Skipped: ${results.skipped}`);
    console.log(`   ❌ Failed: ${results.failed}`);
    console.log(`   🚫 Filtered out: ${results.filtered}`);
    console.log(`   💾 Location: ${channelDir}`);

    return results;
  }

  formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  async generateMediaManifest(messages, channelName) {
    const downloadableMedia = messages.filter(msg => msg.media && msg.media.downloadable !== false);
    const downloadedMedia = downloadableMedia.filter(msg => msg.media.downloaded);
    
    const manifest = {
      generatedAt: new Date().toISOString(),
      channel: channelName,
      stats: {
        totalMessages: messages.length,
        totalDownloadableMedia: downloadableMedia.length,
        successfullyDownloaded: downloadedMedia.length,
        filteredMedia: messages.filter(msg => msg.media && msg.media.skipped).length
      },
      mediaByType: this.groupMediaByType(downloadableMedia),
      files: downloadedMedia.map(msg => ({
        messageId: msg.id,
        date: msg.date,
        mediaType: msg.media.type,
        mimeType: msg.media.mimeType,
        filename: msg.media.filename,
        filepath: msg.media.filepath,
        size: msg.media.downloadSize || null
      }))
    };

    const manifestPath = path.join(this.downloadDir, this.sanitizeFilename(channelName), 'media-manifest.json');
    await fs.writeJson(manifestPath, manifest, { spaces: 2 });
    
    console.log(`📄 Media manifest saved: ${manifestPath}`);
    return manifestPath;
  }

  groupMediaByType(messages) {
    const groups = {};
    messages.forEach(msg => {
      if (msg.media && msg.media.mimeType) {
        const mainType = msg.media.mimeType.split('/')[0];
        groups[mainType] = groups[mainType] || 0;
        groups[mainType]++;
      } else if (msg.media && msg.media.type) {
        const type = msg.media.type;
        groups[type] = groups[type] || 0;
        groups[type]++;
      }
    });
    return groups;
  }
}

module.exports = MediaDownloader;