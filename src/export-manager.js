const fs = require('fs-extra');
const path = require('path');
const moment = require('moment');

class ExportManager {
  constructor(exportDir = './exports') {
    this.exportDir = exportDir;
  }

  async ensureExportDir() {
    await fs.ensureDir(this.exportDir);
  }

  async exportToJSON(messages, channelName, format = 'pretty') {
    await this.ensureExportDir();
    
    const timestamp = moment().format('YYYY-MM-DD_HH-mm-ss');
    const filename = `channel_${channelName}_${timestamp}.json`;
    const filepath = path.join(this.exportDir, filename);

    const exportData = {
      exportInfo: {
        exportedAt: new Date().toISOString(),
        channel: channelName,
        totalMessages: messages.length,
        format: 'telegram-channel-export-v1'
      },
      messages: messages
    };

    const jsonString = format === 'pretty' 
      ? JSON.stringify(exportData, null, 2)
      : JSON.stringify(exportData);

    await fs.writeFile(filepath, jsonString);
    console.log(`💾 Exported ${messages.length} messages to: ${filepath}`);
    
    return filepath;
  }

  async exportToCSV(messages, channelName) {
    await this.ensureExportDir();
    
    const timestamp = moment().format('YYYY-MM-DD_HH-mm-ss');
    const filename = `channel_${channelName}_${timestamp}.csv`;
    const filepath = path.join(this.exportDir, filename);

    // Create CSV header
    let csv = 'ID,Date,Text,Views,Forwards,Replies,Reactions,MediaType,PostAuthor\n';

    // Add rows
    for (const msg of messages) {
      const text = this.escapeCSV(msg.text || '');
      const reactions = msg.reactions ? msg.reactions.length : 0;
      const mediaType = msg.media ? msg.media.type : '';
      const postAuthor = msg.postAuthor ? this.escapeCSV(msg.postAuthor) : '';

      csv += `${msg.id},"${msg.date}","${text}",${msg.views},${msg.forwards},${msg.replies ? 1 : 0},${reactions},"${mediaType}","${postAuthor}"\n`;
    }

    await fs.writeFile(filepath, csv);
    console.log(`💾 Exported ${messages.length} messages to CSV: ${filepath}`);
    
    return filepath;
  }

  escapeCSV(text) {
    return text.replace(/"/g, '""').replace(/\n/g, ' ').replace(/\r/g, ' ');
  }

  async generateReport(messages, channelName) {
    const report = {
      channel: channelName,
      exportDate: new Date().toISOString(),
      totalMessages: messages.length,
      dateRange: this.getDateRange(messages),
      stats: {
        withMedia: messages.filter(m => m.media).length,
        withReplies: messages.filter(m => m.replies).length,
        withReactions: messages.filter(m => m.reactions).length,
        averageViews: this.calculateAverage(messages, 'views'),
        averageForwards: this.calculateAverage(messages, 'forwards'),
      }
    };

    const reportFilename = `report_${channelName}_${moment().format('YYYY-MM-DD_HH-mm-ss')}.json`;
    const reportPath = path.join(this.exportDir, reportFilename);
    
    await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
    console.log(`📊 Generated report: ${reportPath}`);
    
    return report;
  }

  getDateRange(messages) {
    if (messages.length === 0) return null;
    
    const dates = messages.map(m => new Date(m.date)).filter(d => !isNaN(d));
    return {
      oldest: new Date(Math.min(...dates)).toISOString(),
      newest: new Date(Math.max(...dates)).toISOString()
    };
  }

  calculateAverage(messages, field) {
    const values = messages.map(m => m[field] || 0).filter(v => !isNaN(v));
    if (values.length === 0) return 0;
    return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  }
}

module.exports = ExportManager;