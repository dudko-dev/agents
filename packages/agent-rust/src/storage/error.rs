//! The one error of the storage ports: a code of the contract and a message.

/// Why a storage operation was refused, or failed. [`ErrorCode::as_str`] is the contract's code.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum ErrorCode {
    InvalidArgument,
    InvalidCursor,
    NotFound,
    BlobMissing,
    BlobMismatch,
    InlineTooLarge,
    ModelMismatch,
    SchemaTooNew,
    /// The simulated crash of the conformance hooks.
    Crashed,
    /// The database failed (I/O, a lost connection, a row it cannot read): no code of the
    /// contract.
    Internal,
}

impl ErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            ErrorCode::InvalidArgument => "invalid_argument",
            ErrorCode::InvalidCursor => "invalid_cursor",
            ErrorCode::NotFound => "not_found",
            ErrorCode::BlobMissing => "blob_missing",
            ErrorCode::BlobMismatch => "blob_mismatch",
            ErrorCode::InlineTooLarge => "inline_too_large",
            ErrorCode::ModelMismatch => "model_mismatch",
            ErrorCode::SchemaTooNew => "schema_too_new",
            ErrorCode::Crashed => "crashed",
            ErrorCode::Internal => "internal",
        }
    }
}

/// An operation's failure. A failed operation changed nothing.
#[derive(Clone, Debug, thiserror::Error)]
#[error("{message}")]
pub struct StorageError {
    pub code: ErrorCode,
    pub message: String,
}

impl StorageError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::InvalidArgument, message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Internal, message)
    }

    pub fn blob_missing(sha256: &str) -> Self {
        Self::new(ErrorCode::BlobMissing, format!("no complete blob {sha256}"))
    }

    /// What a backend answers for an optional operation it does not have: the shared runner
    /// skips the scenarios of an operation that says this.
    pub fn not_implemented(op: &str) -> Self {
        Self::invalid(format!("not implemented: {op}"))
    }
}

pub type StorageResult<T> = std::result::Result<T, StorageError>;
