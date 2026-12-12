import multer from "multer";
import path from "path";
import fs from "fs";

// Upload folder
const uploadPath = "uploads";
if (!fs.existsSync(uploadPath)) {
  fs.mkdirSync(uploadPath, { recursive: true });
}

// Storage config
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadPath);
  },
  filename: function (req, file, cb) {
    const uniqueName = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, uniqueName + path.extname(file.originalname));
  },
});

const imageTypes = /jpeg|jpg|png|webp/;
const pdfTypes = /pdf/;
const xlsxTypes = /xlsx|xls/;
const videoTypes = /mp4|avi|mov|wmv|flv|webm|mkv/;
const audioTypes = /mp3|wav|ogg|mpeg/;
const zipTypes = /zip|rar|7z/;

// Fields where different file types are allowed
const pdfAllowedFields = ["assignmentFiles", "cv", "aadharCard", "submittedFile", "feeReceipt", "aadharFront", "aadharBack"];
const imageAllowedFields = ["profilePhoto", "image", "assignmentFiles", "submittedFile", "aadharCard", "thumbnail", "feeReceipt", "aadharFront", "aadharBack"];
const xlsxAllowedFields = ["importFile"];
const videoAllowedFields = ["video"];
const audioAllowedFields = ["sound"];
const zipAllowedFields = ["assignmentFiles", "submittedFile"];

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase().replace('.', '');
  const mime = file.mimetype;

  const isImage = imageTypes.test(ext) && imageTypes.test(mime);
  const isPdf =
    pdfTypes.test(ext) &&
    (mime === "application/pdf" ||
      mime === "application/x-pdf" ||
      mime === "application/octet-stream" ||
      !mime);
  const isXlsx = xlsxTypes.test(ext) && (
    mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    mime === "application/vnd.ms-excel"
  );
  const isVideo = videoTypes.test(ext) && mime.startsWith("video/");
  const isAudio = audioTypes.test(ext) && (mime.startsWith("audio/") || mime === "application/ogg" || mime === "video/ogg");
  const isZip = zipTypes.test(ext) && (
    mime === "application/zip" ||
    mime === "application/x-zip-compressed" ||
    mime === "application/x-rar-compressed" ||
    mime === "application/x-7z-compressed" ||
    mime === "application/octet-stream"
  );

  if (isZip) {
    if (zipAllowedFields.includes(file.fieldname)) {
      return cb(null, true);
    } else {
      return cb(new Error(`ZIP/RAR file is not allowed for ${file.fieldname}`), false);
    }
  }

  if (isXlsx) {
    if (xlsxAllowedFields.includes(file.fieldname)) {
      return cb(null, true);
    } else {
      return cb(new Error(`Excel file is not allowed for ${file.fieldname}`), false);
    }
  }

  // Check if field is allowed for Video
  if (isVideo) {
    if (videoAllowedFields.includes(file.fieldname)) {
      return cb(null, true);
    } else {
      return cb(new Error(`Video is not allowed for ${file.fieldname}`), false);
    }
  }

  // Check if field is allowed for Audio
  if (isAudio) {
    if (audioAllowedFields.includes(file.fieldname)) {
      return cb(null, true);
    } else {
      return cb(new Error(`Audio is not allowed for ${file.fieldname}`), false);
    }
  }

  // Check if field is allowed for PDF
  if (isPdf) {
    if (pdfAllowedFields.includes(file.fieldname)) {
      return cb(null, true);
    } else {
      return cb(new Error(`PDF is not allowed for ${file.fieldname}`), false);
    }
  }

  // Check if field is allowed for Image
  if (isImage) {
    if (imageAllowedFields.includes(file.fieldname)) {
      return cb(null, true);
    } else {
      return cb(new Error(`Image is not allowed for ${file.fieldname}`), false);
    }
  }

  return cb(
    new Error(
      "Invalid file type. Allowed: images, PDF, ZIP/RAR (for assignments), videos, audio, Excel (for import)."
    ),
    false
  );
};

// Multer instance
const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 100 * 1024 * 1024, // 100MB for videos
  },
});

export default upload;
