const express = require("express");
const path = require("path");
const fs = require("fs");
const fsp = require("fs/promises");
const crypto = require("crypto");
const multer = require("multer");
const dotenv = require("dotenv");
const {
  S3Client,
  PutObjectCommand,
  ListObjectsV2Command,
  HeadBucketCommand,
  CreateBucketCommand,
  GetObjectCommand
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3000);

const requiredEnv = [
  "S3_ENDPOINT",
  "S3_REGION",
  "S3_BUCKET",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY"
];

for (const key of requiredEnv) {
  if (!process.env[key]) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
}

function parseBooleanEnv(rawValue, defaultValue) {
  if (rawValue == null || rawValue === "") {
    return defaultValue;
  }
  const normalized = String(rawValue).trim().toLowerCase();
  return !["false", "0", "no", "off"].includes(normalized);
}

function normalizeEndpoint(rawEndpoint, storagePort, storageUseSsl) {
  const trimmed = String(rawEndpoint || "").trim();
  const useSsl = parseBooleanEnv(storageUseSsl, true);
  const withProtocol = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed)
    ? trimmed
    : `${useSsl ? "https" : "http"}://${trimmed}`;

  try {
    const url = new URL(withProtocol);
    if (!url.hostname) {
      throw new Error("Missing hostname");
    }
    url.protocol = useSsl ? "https:" : "http:";
    if (!url.port && storagePort) {
      url.port = String(storagePort);
    }
    return url.toString().replace(/\/$/, "");
  } catch (_error) {
    throw new Error(
      `Invalid S3_ENDPOINT "${rawEndpoint}". Use a full URL like "https://s3.web.fh-kufstein.ac.at".`
    );
  }
}

const DATA_DIR = path.join(__dirname, "data");
const COUNTS_FILE = path.join(DATA_DIR, "download-counts.json");
const TMP_DIR = path.join(__dirname, "tmp");
const s3Endpoint = normalizeEndpoint(
  process.env.S3_ENDPOINT,
  process.env.STORAGE_PORT,
  process.env.STORAGE_USE_SSL
);

const s3 = new S3Client({
  region: process.env.S3_REGION,
  endpoint: s3Endpoint,
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false",
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY
  }
});

const bucket = process.env.S3_BUCKET;
const signedUrlExpiresInSeconds = Number(process.env.S3_SIGNED_URL_TTL || 3600);

let downloadCounts = {};

async function ensureDirs() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.mkdir(TMP_DIR, { recursive: true });
}

async function loadDownloadCounts() {
  try {
    const raw = await fsp.readFile(COUNTS_FILE, "utf8");
    downloadCounts = JSON.parse(raw);
    if (!downloadCounts || typeof downloadCounts !== "object") {
      downloadCounts = {};
    }
  } catch (error) {
    if (error.code === "ENOENT") {
      downloadCounts = {};
      await persistDownloadCounts();
      return;
    }
    throw error;
  }
}

async function persistDownloadCounts() {
  await fsp.writeFile(COUNTS_FILE, JSON.stringify(downloadCounts, null, 2), "utf8");
}

function incrementDownloadCount(key) {
  downloadCounts[key] = (downloadCounts[key] || 0) + 1;
  return persistDownloadCounts();
}

function getDownloadCount(key) {
  return downloadCounts[key] || 0;
}

function createObjectKey(originalName) {
  const safeName = path.basename(originalName).replace(/\s+/g, "_");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const randomSuffix = crypto.randomBytes(4).toString("hex");
  return `${timestamp}-${randomSuffix}-${safeName}`;
}

async function ensureBucketExists() {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch (error) {
    const statusCode = error?.$metadata?.httpStatusCode;
    if (statusCode === 404) {
      await s3.send(new CreateBucketCommand({ Bucket: bucket }));
      return;
    }
    if (statusCode === 403) {
      throw new Error(
        `S3 access denied (403) for bucket "${bucket}" at "${s3Endpoint}". ` +
          "Check S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, and bucket permissions."
      );
    }
    throw error;
  }
}

const upload = multer({
  dest: TMP_DIR,
  limits: {
    files: 20,
    fileSize: Number(process.env.MAX_FILE_SIZE_BYTES || 10 * 1024 * 1024 * 1024)
  }
});

app.use(express.static(path.join(__dirname, "public")));
app.use(express.json());

app.post("/api/upload", upload.array("files", 20), async (req, res) => {
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: "No files uploaded" });
  }

  const uploaded = [];
  try {
    for (const file of req.files) {
      const key = createObjectKey(file.originalname);
      const stream = fs.createReadStream(file.path);
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: stream,
          ContentType: file.mimetype || "application/octet-stream"
        })
      );
      uploaded.push({
        key,
        name: file.originalname,
        size: file.size
      });
    }
    return res.status(201).json({ uploaded });
  } catch (error) {
    return res.status(500).json({
      error: "Upload to S3 failed",
      details: error.message
    });
  } finally {
    for (const file of req.files) {
      fsp.unlink(file.path).catch(() => {});
    }
  }
});

app.get("/api/files", async (_req, res) => {
  try {
    const response = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket
      })
    );

    const files = (response.Contents || [])
      .sort((a, b) => (b.LastModified || 0) - (a.LastModified || 0))
      .map((obj) => ({
        key: obj.Key,
        size: obj.Size,
        lastModified: obj.LastModified,
        downloadCount: getDownloadCount(obj.Key),
        downloadPath: `/download?key=${encodeURIComponent(obj.Key)}`
      }));

    return res.json({ files });
  } catch (error) {
    return res.status(500).json({
      error: "Failed to list files",
      details: error.message
    });
  }
});

app.get("/api/files/:encodedKey/link", async (req, res) => {
  const key = decodeURIComponent(req.params.encodedKey);
  return res.json({
    key,
    downloadPath: `/download?key=${encodeURIComponent(key)}`
  });
});

app.get("/download", async (req, res) => {
  const key = req.query.key;
  if (!key || typeof key !== "string") {
    return res.status(400).send("Missing key");
  }

  try {
    const signedUrl = await getSignedUrl(
      s3,
      new GetObjectCommand({
        Bucket: bucket,
        Key: key
      }),
      { expiresIn: signedUrlExpiresInSeconds }
    );
    await incrementDownloadCount(key);
    return res.redirect(signedUrl);
  } catch (error) {
    return res.status(500).send(`Download failed: ${error.message}`);
  }
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

async function start() {
  await ensureDirs();
  await loadDownloadCounts();
  await ensureBucketExists();
  app.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

start().catch((error) => {
  console.error("Fatal startup error:", error.message || error);
  process.exit(1);
});
