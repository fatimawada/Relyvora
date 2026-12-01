'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  FileText,
  Film,
  Image as ImageIcon,
  RefreshCw,
  Trash2,
  Upload,
  AlertCircle,
} from 'lucide-react';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'application/pdf',
]);

const MAX_IMAGE_PDF_BYTES = 10 * 1024 * 1024; // 10 MB (matches lib/evidenceStorage.ts)
const MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB (matches lib/evidenceStorage.ts)

export interface EvidenceUploadFieldProps {
  id?: string;
  label: string;
  helperText?: string;
  file: File | null;
  onFileChange: (file: File | null) => void;
  required?: boolean;
  disabled?: boolean;
  allowCameraCapture?: boolean;
  isUploading?: boolean;
  successMessage?: string | null;
  errorMessage?: string | null;
  compact?: boolean;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function validateClientFile(candidate: File): string | null {
  const mime = (candidate.type || '').toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(mime)) {
    return 'Unsupported file type. Please choose a JPG, PNG, WebP, PDF, or MP4 file.';
  }
  const limit = mime === 'video/mp4' ? MAX_VIDEO_BYTES : MAX_IMAGE_PDF_BYTES;
  if (candidate.size <= 0) {
    return 'The selected file is empty. Please choose another file.';
  }
  if (candidate.size > limit) {
    const limitMb = mime === 'video/mp4' ? 25 : 10;
    return `File is too large (${formatFileSize(candidate.size)}). Maximum allowed is ${limitMb} MB.`;
  }
  return null;
}

export function EvidenceUploadField({
  id,
  label,
  helperText = 'Accepted: JPG, PNG, WebP, or PDF (max 10 MB), MP4 video (max 25 MB). Stored privately.',
  file,
  onFileChange,
  required = false,
  disabled = false,
  allowCameraCapture = true,
  isUploading = false,
  successMessage = null,
  errorMessage = null,
  compact = false,
}: EvidenceUploadFieldProps) {
  const autoId = useId();
  const fieldId = id || `evidence-upload-${autoId}`;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const isImage = Boolean(file && file.type.startsWith('image/'));
  const isVideo = Boolean(file && file.type.startsWith('video/'));

  const previewUrl = useMemo(() => {
    if (!file || !file.type.startsWith('image/')) return null;
    try {
      return URL.createObjectURL(file);
    } catch {
      return null;
    }
  }, [file]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const handleSelectCandidate = (candidate: File | null | undefined) => {
    setLocalError(null);
    if (!candidate) return;
    const validationErr = validateClientFile(candidate);
    if (validationErr) {
      setLocalError(validationErr);
      onFileChange(null);
      return;
    }
    onFileChange(candidate);
  };

  const handleClear = () => {
    setLocalError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    onFileChange(null);
  };

  const activeError = errorMessage || localError;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={fieldId} className="text-xs font-semibold text-main flex items-center gap-1.5">
          <Upload className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
          <span>
            {label}
            {required && <span className="text-rose-600 ml-0.5">*</span>}
          </span>
        </label>
      </div>

      {/* Hidden native inputs driven by accessible branded controls */}
      <input
        ref={fileInputRef}
        id={fieldId}
        type="file"
        accept="image/jpeg,image/png,image/webp,video/mp4,application/pdf"
        disabled={disabled || isUploading}
        onChange={(e) => handleSelectCandidate(e.target.files?.[0])}
        className="sr-only"
      />
      {allowCameraCapture && (
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          disabled={disabled || isUploading}
          onChange={(e) => handleSelectCandidate(e.target.files?.[0])}
          className="sr-only"
          aria-hidden="true"
          tabIndex={-1}
        />
      )}

      {!file ? (
        <div
          onDragOver={(e) => {
            if (disabled || isUploading) return;
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            if (disabled || isUploading) return;
            e.preventDefault();
            setIsDragging(false);
            handleSelectCandidate(e.dataTransfer.files?.[0]);
          }}
          className={`rounded-2xl border-2 border-dashed transition-colors ${
            isDragging
              ? 'border-accent bg-accent/5'
              : activeError
                ? 'border-rose-300 bg-rose-50/40'
                : 'border-border bg-surface hover:border-accent/50'
          } ${compact ? 'p-3.5' : 'p-4 sm:p-5'}`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-accent/10 text-accent border border-accent/20 flex items-center justify-center shrink-0">
                <Upload className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-main">
                  Select a photo, video, or waybill receipt
                </p>
                <p className="text-[11px] text-muted mt-0.5 leading-relaxed">{helperText}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={disabled || isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-accent hover:opacity-95 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Choose file</span>
              </button>

              {allowCameraCapture && (
                <button
                  type="button"
                  disabled={disabled || isUploading}
                  onClick={() => cameraInputRef.current?.click()}
                  className="min-h-[38px] px-3.5 py-2 rounded-xl bg-site hover:bg-border/35 border border-border text-main text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Camera className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                  <span>Take photo</span>
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-surface p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {isImage && previewUrl ? (
                <img
                  src={previewUrl}
                  alt={`Preview of ${file.name}`}
                  className="w-12 h-12 rounded-xl object-cover border border-border shrink-0 bg-site"
                />
              ) : (
                <div className="w-12 h-12 rounded-xl bg-site border border-border flex items-center justify-center shrink-0 text-accent">
                  {isVideo ? (
                    <Film className="w-5 h-5" aria-hidden="true" />
                  ) : isImage ? (
                    <ImageIcon className="w-5 h-5" aria-hidden="true" />
                  ) : (
                    <FileText className="w-5 h-5" aria-hidden="true" />
                  )}
                </div>
              )}

              <div className="min-w-0">
                <p className="text-xs font-semibold text-main truncate">{file.name}</p>
                <p className="text-[11px] text-muted mt-0.5">
                  {formatFileSize(file.size)} &middot; Ready for private upload
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={disabled || isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-site hover:bg-border/35 border border-border text-[11px] font-semibold text-main inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3 h-3 text-accent" aria-hidden="true" />
                <span>Replace</span>
              </button>
              <button
                type="button"
                disabled={disabled || isUploading}
                onClick={handleClear}
                aria-label="Remove selected file"
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-[11px] font-semibold text-rose-700 inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                <span>Remove</span>
              </button>
            </div>
          </div>

          {isUploading && (
            <div role="status" className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px] font-medium text-accent">
                <span>Uploading to private storage...</span>
                <span>Please wait</span>
              </div>
              <div className="w-full h-1.5 bg-site rounded-full overflow-hidden border border-border">
                <div className="h-full w-2/3 bg-accent rounded-full animate-pulse" />
              </div>
            </div>
          )}
        </div>
      )}

      {successMessage && !activeError && (
        <p role="status" className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{successMessage}</span>
        </p>
      )}

      {activeError && (
        <p role="alert" className="text-[11px] font-semibold text-rose-700 flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{activeError}</span>
        </p>
      )}
    </div>
  );
}
