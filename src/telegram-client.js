const { TelegramClient } = require("telegram");
const { StringSession } = require("telegram/sessions");
const input = require("input");
const fs = require("fs-extra");
const path = require("path");
const mime = require("mime-types");

class TelegramExportClient {
  constructor(apiId, apiHash, sessionPath = "./config/session.txt") {
    this.apiId = apiId;
    this.apiHash = apiHash;
    this.sessionPath = sessionPath;
    this.client = null;
    this.isConnected = false;
  }

  async initialize() {
    let sessionString = "";
    try {
      if (await fs.pathExists(this.sessionPath)) {
        sessionString = await fs.readFile(this.sessionPath, "utf-8");
        console.log("📁 Loaded existing session");
      }
    } catch (error) {
      console.log("🆕 Creating new session");
    }

    const stringSession = new StringSession(sessionString);

    this.client = new TelegramClient(stringSession, this.apiId, this.apiHash, {
      connectionRetries: 5,
      useWSS: true,
      timeout: 60000,
      requestRetries: 3,
      crashOnBrokenSession: false,
    });

    this.client.addEventHandler(this.handleFloodWait.bind(this));
  }

  async handleFloodWait(update) {
    if (
      update.className === "UpdateShort" &&
      update.update &&
      update.update.floodWait
    ) {
      const waitTime = update.update.floodWait;
      console.log(`⏳ Flood wait detected: ${waitTime} seconds`);
      await new Promise((resolve) => setTimeout(resolve, waitTime * 1000));
    }
  }

  async connect() {
    if (this.isConnected) return;

    await this.client.start({
      phoneNumber: async () => await input.text("📱 Enter your phone number: "),
      password: async () =>
        await input.text("🔐 Enter your 2FA password (if any): "),
      phoneCode: async () =>
        await input.text("📲 Enter the verification code: "),
      onError: (err) => {
        console.error("❌ Connection error:", err);
        throw err;
      },
    });

    const sessionString = this.client.session.save();
    await fs.ensureDir(path.dirname(this.sessionPath));
    await fs.writeFile(this.sessionPath, sessionString);

    this.isConnected = true;
    console.log("✅ Successfully connected to Telegram");
  }

  // ENHANCED: Media filtering method
  shouldDownloadMedia(message) {
    if (!message.media) return false;

    const media = message.media;
    const mediaType = media.className;

    // Always allow text messages (no media)
    if (!mediaType) return false;

    // Filter specific media types we WANT
    if (mediaType === "MessageMediaDocument") {
      const document = media.document;
      if (document && document.mimeType) {
        const mimeType = document.mimeType;

        // ALLOW: Audio files
        if (mimeType.startsWith("audio/")) return true;

        // ALLOW: Video files
        if (mimeType.startsWith("video/")) return true;

        // ALLOW: Documents (PDF, Word, Excel, etc.)
        if (
          mimeType === "application/pdf" ||
          mimeType.includes("word") ||
          mimeType.includes("excel") ||
          mimeType.includes("powerpoint") ||
          mimeType.includes("document") ||
          mimeType === "application/octet-stream"
        )
          return true;

        // BLOCK: Stickers, GIFs, animated stickers
        if (
          mimeType === "image/webp" || // Stickers
          (mimeType === "video/mp4" && document.size < 1024 * 1024) // Small MP4s might be GIFs
        )
          return false;
      }

      // Check for sticker attributes
      if (document.attributes) {
        for (const attr of document.attributes) {
          if (
            attr.className === "DocumentAttributeSticker" ||
            attr.className === "DocumentAttributeCustomEmoji" ||
            attr.className === "DocumentAttributeAnimated"
          ) {
            return false; // Block stickers, custom emojis, and animated content
          }
        }
      }

      // Allow other documents by default
      return true;
    }

    // BLOCK: Photos (if you don't want images)
    if (mediaType === "MessageMediaPhoto") {
      return false; // Skip photos
    }

    // BLOCK: Web pages, contacts, locations, polls, etc.
    if (
      mediaType === "MessageMediaWebPage" ||
      mediaType === "MessageMediaContact" ||
      mediaType === "MessageMediaGeo" ||
      mediaType === "MessageMediaVenue" ||
      mediaType === "MessageMediaGame" ||
      mediaType === "MessageMediaInvoice" ||
      mediaType === "MessageMediaPoll"
    ) {
      return false;
    }

    return false; // Default: block unknown types
  }

  async downloadMedia(message, downloadDir, progressCallback = null) {
    if (!message.media || !this.shouldDownloadMedia(message)) {
      return null;
    }

    try {
      const filename = await this.generateMediaFilename(message);
      const filepath = path.join(downloadDir, filename);

      // Check if file already exists
      if (await fs.pathExists(filepath)) {
        console.log(`📁 Media already exists: ${filename}`);
        return {
          filename,
          filepath,
          status: "exists",
          size: (await fs.stat(filepath)).size,
        };
      }

      console.log(`📥 Downloading: ${filename}`);

      // Download the media file
      const result = await this.client.downloadMedia(message, {
        outputFile: filepath,
        progressCallback: progressCallback,
      });

      const stats = await fs.stat(filepath);

      return {
        filename,
        filepath,
        size: stats.size,
        status: "downloaded",
      };
    } catch (error) {
      console.error(
        `❌ Failed to download media for message ${message.id}:`,
        error.message
      );
      return {
        error: error.message,
        status: "failed",
      };
    }
  }

  async generateMediaFilename(message) {
    const date = message.date
      ? this.formatDate(message.date).split("T")[0]
      : "unknown-date";
    const messageId = message.id;
    const media = message.media;

    let extension = "bin";
    let mediaType = "unknown";

    // Determine file extension and type based on media
    if (media.className === "MessageMediaDocument") {
      const document = media.document;
      if (document && document.mimeType) {
        extension = mime.extension(document.mimeType) || "bin";

        if (document.mimeType.startsWith("audio/")) {
          mediaType = "audio";
        } else if (document.mimeType.startsWith("video/")) {
          mediaType = "video";
        } else {
          mediaType = "document";
        }

        // Use original filename if available
        if (document.fileName) {
          const originalName = document.fileName;
          const originalExt = path.extname(originalName) || `.${extension}`;
          return `${date}_${messageId}_${mediaType}_${path.basename(
            originalName,
            originalExt
          )}${originalExt}`;
        }
      }
    }

    // Sanitize text for filename
    const textSnippet = message.text
      ? message.text
          .replace(/[^a-zA-Z0-9\u0600-\u06FF\u0900-\u097F]/g, "_")
          .substring(0, 20)
      : "media";

    return `${date}_${messageId}_${mediaType}_${textSnippet}.${extension}`;
  }

  extractMediaInfo(message) {
    if (!message.media) return null;

    try {
      const media = message.media;

      // Check if we should download this media type
      if (!this.shouldDownloadMedia(message)) {
        return {
          type: media.className || "Unknown",
          skipped: true,
          reason: "Filtered out (sticker/GIF/photo/etc.)",
        };
      }

      const info = {
        type: media.className || "Unknown",
        size: media.size || null,
        mimeType: media.mimeType || null,
        duration: media.duration || null,
        dimensions:
          media.width && media.height
            ? {
                width: media.width,
                height: media.height,
              }
            : null,
        title: this.safeToString(media.title),
        performer: this.safeToString(media.performer),
        fileName: this.safeToString(media.fileName),
        downloadable: true,
      };

      // Add document attributes for filtering info
      if (media.document && media.document.attributes) {
        info.attributes = media.document.attributes.map((attr) => ({
          type: attr.className,
          alt: attr.alt,
          stickerSet: attr.stickerSet,
          animated: attr.animated,
        }));
      }

      return info;
    } catch (error) {
      console.warn("⚠️ Error extracting media info:", error.message);
      return { type: "Error", error: error.message };
    }
  }

  async getChannelEntity(channelIdentifier) {
    try {
      return await this.client.getEntity(channelIdentifier);
    } catch (error) {
      console.error(
        `❌ Error accessing channel ${channelIdentifier}:`,
        error.message
      );
      throw error;
    }
  }

  async getChannelHistory(channelEntity, limit = 0, offsetId = 0) {
    const allMessages = [];
    let lastMessageId = offsetId;
    let hasMore = true;
    let batchCount = 0;

    console.log(
      `📥 Starting export from channel: ${
        channelEntity.title || channelEntity.username
      }`
    );
    console.log(`📊 Limit: ${limit === 0 ? "Unlimited" : limit} messages`);

    while (hasMore) {
      try {
        const messages = await this.client.getMessages(channelEntity, {
          limit: 100,
          offsetId: lastMessageId,
        });

        if (messages.length === 0) {
          hasMore = false;
          console.log("📭 No more messages found");
          break;
        }

        let validMessagesInBatch = 0;
        for (const message of messages) {
          if (message.id > 0) {
            try {
              const formattedMessage = this.formatMessage(
                message,
                channelEntity
              );
              allMessages.push(formattedMessage);
              lastMessageId = message.id;
              validMessagesInBatch++;
            } catch (formatError) {
              console.warn(
                `⚠️ Could not format message ${message.id}:`,
                formatError.message
              );
            }
          }
        }

        batchCount++;
        console.log(
          `📦 Batch ${batchCount}: ${validMessagesInBatch} valid messages (Total: ${allMessages.length})`
        );

        // Rate limiting
        await this.delay(1000);

        // Check limits
        if (limit > 0 && allMessages.length >= limit) {
          console.log(`🎯 Reached specified limit of ${limit} messages`);
          hasMore = false;
          break;
        }

        if (messages.length < 100) {
          hasMore = false;
          console.log("🏁 Reached the beginning of channel history");
        }
      } catch (error) {
        console.error("❌ Error fetching messages:", error.message);

        if (
          error.errorMessage === "FLOOD_WAIT" ||
          error.message.includes("FLOOD_WAIT")
        ) {
          const waitTime = error.seconds || 10;
          console.log(`⏳ Flood wait: ${waitTime} seconds`);
          await this.delay(waitTime * 1000);
        } else {
          console.log("🔄 Waiting 5 seconds before retry...");
          await this.delay(5000);
        }
      }
    }

    console.log(
      `✅ Export completed: ${allMessages.length} messages collected`
    );
    return allMessages;
  }

  // MEDIA DOWNLOAD METHODS
  async downloadMedia(message, downloadDir, progressCallback = null) {
    if (!message.media) {
      return null;
    }

    try {
      const filename = await this.generateMediaFilename(message);
      const filepath = path.join(downloadDir, filename);

      // Check if file already exists
      if (await fs.pathExists(filepath)) {
        console.log(`📁 Media already exists: ${filename}`);
        return {
          filename,
          filepath,
          status: "exists",
          size: (await fs.stat(filepath)).size,
        };
      }

      console.log(`📥 Downloading: ${filename}`);

      // Download the media file
      const result = await this.client.downloadMedia(message, {
        outputFile: filepath,
        progressCallback: progressCallback,
      });

      const stats = await fs.stat(filepath);

      return {
        filename,
        filepath,
        size: stats.size,
        status: "downloaded",
      };
    } catch (error) {
      console.error(
        `❌ Failed to download media for message ${message.id}:`,
        error.message
      );
      return {
        error: error.message,
        status: "failed",
      };
    }
  }

  async generateMediaFilename(message) {
    const date = message.date
      ? this.formatDate(message.date).split("T")[0]
      : "unknown-date";
    const messageId = message.id;
    const media = message.media;

    let extension = "bin";
    let mediaType = "unknown";

    // Determine file extension and type based on media
    if (media.className === "MessageMediaPhoto") {
      extension = "jpg";
      mediaType = "photo";
    } else if (media.className === "MessageMediaDocument") {
      const document = media.document;
      if (document && document.mimeType) {
        extension = mime.extension(document.mimeType) || "bin";
        if (document.mimeType.startsWith("video/")) {
          mediaType = "video";
        } else if (document.mimeType.startsWith("audio/")) {
          mediaType = "audio";
        } else if (document.mimeType === "application/pdf") {
          mediaType = "document";
        } else {
          mediaType = "document";
        }
      } else {
        mediaType = "file";
        extension = "bin";
      }
    } else if (media.className === "MessageMediaWebPage") {
      mediaType = "webpage";
      extension = "html";
    }

    // Sanitize filename
    const textSnippet = message.text
      ? message.text
          .replace(/[^a-zA-Z0-9\u0600-\u06FF\u0900-\u097F]/g, "_")
          .substring(0, 30)
      : "media";

    return `${date}_${messageId}_${mediaType}_${textSnippet}.${extension}`;
  }

  formatMessage(message, channel) {
    try {
      const formattedMessage = {
        id: message.id,
        date: this.formatDate(message.date),
        text: this.safeToString(message.text || message.message || ""),
        media: this.extractMediaInfo(message),
        views: message.views || 0,
        forwards: message.forwards || 0,
        replies: this.extractReplyInfo(message),
        reactions: this.extractReactions(message),
        editDate: this.formatDate(message.editDate),
        postAuthor: this.safeToString(message.postAuthor),
        channel: {
          id: channel.id,
          title: this.safeToString(channel.title),
          username: this.safeToString(channel.username),
        },
        // Store original message for media download
        _raw: message,
      };

      // Add download status placeholder
      if (formattedMessage.media) {
        formattedMessage.media.downloaded = false;
        formattedMessage.media.filename = null;
        formattedMessage.media.filepath = null;
      }

      return formattedMessage;
    } catch (error) {
      console.warn(`⚠️ Error formatting message ${message.id}:`, error.message);
      return {
        id: message.id,
        date: "1970-01-01T00:00:00.000Z",
        text: "[Message could not be parsed]",
        error: error.message,
        channel: {
          id: channel.id,
          title: this.safeToString(channel.title),
          username: this.safeToString(channel.username),
        },
      };
    }
  }

  extractMediaInfo(message) {
    if (!message.media) return null;

    try {
      const media = message.media;
      const info = {
        type: media.className || "Unknown",
        size: media.size || null,
        mimeType: media.mimeType || null,
        duration: media.duration || null,
        dimensions:
          media.width && media.height
            ? {
                width: media.width,
                height: media.height,
              }
            : null,
        title: this.safeToString(media.title),
        performer: this.safeToString(media.performer),
        fileName: this.safeToString(media.fileName),
      };

      return info;
    } catch (error) {
      console.warn("⚠️ Error extracting media info:", error.message);
      return { type: "Error", error: error.message };
    }
  }

  formatDate(date) {
    if (!date) return null;

    try {
      if (date instanceof Date) {
        return date.toISOString();
      } else if (typeof date === "number") {
        return new Date(date * 1000).toISOString();
      } else if (typeof date === "string") {
        return new Date(date).toISOString();
      } else if (date && typeof date === "object") {
        if (date.toISOString && typeof date.toISOString === "function") {
          return date.toISOString();
        }
      }

      const dateObj = new Date(date);
      return isNaN(dateObj.getTime()) ? null : dateObj.toISOString();
    } catch (error) {
      console.warn("⚠️ Could not format date:", date, error.message);
      return null;
    }
  }

  safeToString(value) {
    if (value === null || value === undefined) return "";
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean")
      return value.toString();

    try {
      return String(value);
    } catch (error) {
      return "[Unstringifiable Value]";
    }
  }

  extractReplyInfo(message) {
    if (!message.replyTo) return null;

    try {
      return {
        replyToMsgId: message.replyTo.replyToMsgId,
        replyToTopId: message.replyTo.replyToTopId,
      };
    } catch (error) {
      console.warn("⚠️ Error extracting reply info:", error.message);
      return null;
    }
  }

  extractReactions(message) {
    if (!message.reactions) return null;

    try {
      return message.reactions.results
        ? message.reactions.results.map((reaction) => ({
            emoticon:
              reaction.reaction?.emoticon ||
              reaction.reaction?.className ||
              "unknown",
            count: reaction.count || 0,
          }))
        : null;
    } catch (error) {
      console.warn("⚠️ Error extracting reactions:", error.message);
      return null;
    }
  }

  async delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async disconnect() {
    if (this.client) {
      await this.client.disconnect();
      this.isConnected = false;
      console.log("🔌 Disconnected from Telegram");
    }
  }
}

module.exports = TelegramExportClient;
