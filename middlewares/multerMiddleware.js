import multer from "multer";
import path from "node:path";
import { randomUUID } from "node:crypto";

const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);
const storage = multer.diskStorage({
  destination: (req, file, callback) => callback(null, "./uploads"),
  filename: (req, file, callback) =>
    callback(
      null,
      `findly-${randomUUID()}${path.extname(file.originalname).toLowerCase()}`,
    ),
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) =>
    callback(
      allowed.has(file.mimetype)
        ? null
        : new multer.MulterError("LIMIT_UNEXPECTED_FILE", file.fieldname),
      allowed.has(file.mimetype),
    ),
});

export default upload;
