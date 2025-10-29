const TelegramExportClient = require('./telegram-client');
const ExportManager = require('./export-manager');
const MediaDownloader = require('./media-downloader');
const input = require('input');

class TelegramChannelExporter {
  constructor() {
    this.config = {
      apiId: process.env.TELEGRAM_API_ID,
      apiHash: process.env.TELEGRAM_API_HASH,
    };
    
    this.client = null;
    this.exportManager = new ExportManager();
    this.mediaDownloader = new MediaDownloader();
  }

  async initialize() {
    if (!this.config.apiId || !this.config.apiHash) {
      console.log('❌ Please set TELEGRAM_API_ID and TELEGRAM_API_HASH environment variables');
      console.log('   Get them from: https://my.telegram.org/apps');
      process.exit(1);
    }

    this.client = new TelegramExportClient(parseInt(this.config.apiId), this.config.apiHash);
    await this.client.initialize();
  }

  async run() {
    try {
      await this.initialize();
      await this.client.connect();

      const channelsInput = await input.text('📋 Enter channel usernames or IDs (comma-separated): ');
      const channels = channelsInput.split(',').map(ch => ch.trim()).filter(ch => ch);
      
      const limitInput = await input.text('🎯 Enter message limit (0 for unlimited): ');
      const limit = parseInt(limitInput) || 0;

      // Media download configuration - simplified since we only want audio/video/documents
      const downloadMedia = await input.confirm('📥 Download audio, video, and document files? (y/n): ');
      
      const mediaOptions = {
        concurrentDownloads: 1 // Safe default for rate limiting
      };

      for (const channelIdentifier of channels) {
        console.log(`\n🚀 Starting export for: ${channelIdentifier}`);
        
        try {
          const channelEntity = await this.client.getChannelEntity(channelIdentifier);
          
          if (!channelEntity) {
            console.log(`❌ Channel ${channelIdentifier} not found or inaccessible`);
            continue;
          }

          console.log(`📋 Channel: ${channelEntity.title || 'Unknown'} (${channelEntity.username || 'no username'})`);
          
          const messages = await this.client.getChannelHistory(channelEntity, limit);
          
          if (messages.length === 0) {
            console.log('📭 No messages found in this channel');
            continue;
          }

          const channelName = channelEntity.username || `channel_${channelEntity.id}`;
          
          // Download media if requested (only audio/video/documents)
          if (downloadMedia) {
            console.log(`\n📥 Starting media download for ${channelName}...`);
            console.log('🎯 Downloading: Audio, Video, and Document files only');
            console.log('🚫 Skipping: Stickers, GIFs, Photos, and other media types');
            
            const downloadResults = await this.mediaDownloader.downloadMediaForMessages(
              this.client, 
              messages, 
              channelName, 
              mediaOptions
            );
            
            // Generate media manifest
            await this.mediaDownloader.generateMediaManifest(messages, channelName);
          }
          
          // Export data
          await this.exportManager.exportToJSON(messages, channelName);
          await this.exportManager.exportToCSV(messages, channelName);
          await this.exportManager.generateReport(messages, channelName);
          
          console.log(`✅ Successfully processed ${messages.length} messages from ${channelIdentifier}`);
          
        } catch (error) {
          console.error(`❌ Failed to export ${channelIdentifier}:`, error.message);
        }
        
        // Delay between channels
        await this.client.delay(2000);
      }

      console.log('\n🎉 All channel exports completed!');
      console.log('📄 Text messages: exports/*.json and *.csv');
      console.log('📁 Media files: exports/media/');
      console.log('🚫 Filtered out: Stickers, GIFs, Photos, and other non-essential media');
      
    } catch (error) {
      console.error('💥 Application error:', error);
    } finally {
      if (this.client) {
        await this.client.disconnect();
      }
    }
  }
}

// Error handling
process.on('uncaughtException', (error) => {
  console.error('💥 Uncaught Exception:', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('💥 Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

// Run the application
const exporter = new TelegramChannelExporter();
exporter.run();