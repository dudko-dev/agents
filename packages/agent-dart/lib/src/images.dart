// Attachments sent with a run (`RunOptions.images` / `files`): pictures, PDFs and other files the
// provider reads, as bytes, base64, a data URL or an http(s) URL. A port of the browser core's
// `images.ts`, word for word in what it says.

import 'dart:convert';
import 'dart:typed_data';

import 'llm/model.dart';

/// One attachment of a run (`RunFile`).
class RunFile {
  const RunFile({required this.data, this.mediaType, this.name});

  /// Base64 (no prefix), a data URL ("data:image/png;base64,…"), raw bytes ([Uint8List]), or an
  /// http(s) URL (a [Uri] or a string).
  final Object data;

  /// e.g. "image/png", "application/pdf" - read from a data URL when omitted.
  final String? mediaType;

  /// Shown in the transcript, in memory and in errors.
  final String? name;
}

/// The kinds of attachment the agent reasons about separately: 'image' | 'pdf' | 'file'.
typedef AttachmentKind = String;

final _dataUrl = RegExp(r'^data:([^;,]+)?;base64,(.*)$', dotAll: true);
final _http = RegExp(r'^https?://', caseSensitive: false);

/// The media type of an attachment (declared, from a data URL, or from a URL's extension).
String? mediaTypeOf(RunFile f) {
  if (f.mediaType != null && f.mediaType!.isNotEmpty) return f.mediaType;
  final data = f.data;
  if (data is String) {
    final m = _dataUrl.firstMatch(data);
    if (m != null && m[1] != null) return m[1];
  }
  final url = data is Uri ? data.toString() : (data is String ? data : '');
  if (_http.hasMatch(url) || f.name != null) {
    final path = f.name ?? Uri.parse(url).path;
    final ext = path.split('.').last.toLowerCase();
    if (ext == 'pdf') return 'application/pdf';
    if (const ['png', 'jpg', 'jpeg', 'gif', 'webp'].contains(ext)) {
      return 'image/${ext == 'jpg' ? 'jpeg' : ext}';
    }
  }
  return null;
}

/// 'image' | 'pdf' | 'file'.
AttachmentKind attachmentKind(RunFile f) {
  final mt = mediaTypeOf(f) ?? '';
  if (mt.startsWith('image/')) return 'image';
  if (mt == 'application/pdf') return 'pdf';
  return 'file';
}

const _kindLabel = {'image': 'images', 'pdf': 'PDF files', 'file': 'file attachments'};

const _kindHint = {
  'image':
      'Remove the image, or switch to a vision-capable model such as Gemini, Claude or GPT-4o/GPT-5.',
  'pdf':
      'Convert the PDF to text first (e.g. PDF → Markdown), or switch to a model that reads PDFs such as Gemini, Claude or GPT-4o/GPT-5.',
  'file': 'Paste its text instead, or switch to a model that accepts this file type.',
};

/// Raised when attachments are sent to a model that cannot take them (`ImagesNotSupportedError`
/// for pictures).
class AttachmentsNotSupportedError implements Exception {
  AttachmentsNotSupportedError(String model, this.kind, [String? detail])
    : message =
          'The model "$model" can\'t take ${_kindLabel[kind]}${detail != null ? ' ($detail)' : ''}. ${_kindHint[kind]}';
  final AttachmentKind kind;
  final String message;
  String get name => kind == 'image' ? 'ImagesNotSupportedError' : 'AttachmentsNotSupportedError';
  @override
  String toString() => message;
}

/// The error for a kind.
AttachmentsNotSupportedError unsupportedAttachment(
  String model,
  AttachmentKind kind, [
  String? detail,
]) => AttachmentsNotSupportedError(model, kind, detail);

/// A model's file part: bytes for base64 / a data URL / bytes, a URL for an http(s) link.
FilePart toFilePart(RunFile f) {
  final kind = attachmentKind(f);
  final mediaType = mediaTypeOf(f) ?? (kind == 'image' ? 'image' : 'application/octet-stream');
  final data = f.data;
  if (data is Uint8List) return FilePart(data: data, mediaType: mediaType, name: f.name);
  if (data is Uri) return FilePart(url: data, mediaType: mediaType, name: f.name);
  final s = '$data';
  final m = _dataUrl.firstMatch(s);
  if (m != null) return FilePart(data: base64Decode(m[2]!), mediaType: mediaType, name: f.name);
  if (_http.hasMatch(s)) return FilePart(url: Uri.parse(s), mediaType: mediaType, name: f.name);
  return FilePart(data: base64Decode(s), mediaType: mediaType, name: f.name);
}

final _refusal = RegExp(
  r'image|vision|multimodal|multi-modal|media type|mediatype|pdf|document|unsupported (file|content|part|mime)|does not support (file|content)|invalid content type|image_url|inline_?data|file_?data',
  caseSensitive: false,
);

/// Does a provider error look like a refusal of attachment input?
bool isAttachmentRefusal(Object err) => _refusal.hasMatch('$err');
