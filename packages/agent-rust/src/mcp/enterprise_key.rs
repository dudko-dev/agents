//! A private key held by this process as the signer of a `private_key_jwt` client assertion
//! (the Node core's `privateKey`: a JWK, or PEM - PKCS#8, SEC1 or PKCS#1, as `node:crypto`'s
//! `createPrivateKey` reads them). The signing is `ring`'s - the crate rustls already brings -
//! and, for P-521 (ES512), which `ring` has not, RustCrypto's `p521`: never code of this crate's
//! own.
//!
//! What it keeps: a key signs only under an algorithm it is a key FOR (an EC P-256 key for
//! ES256, P-384 for ES384, P-521 for ES512, an RSA key for RS* / PS*) - an RSA key never signs
//! under an ES name;
//! nothing of the key appears in an error, in `Debug` or in a log (its private members are on
//! the provider's redaction list); a key that is not private, is malformed or does not fit is
//! refused when it is given, not at the first exchange.

use crate::mcp::enterprise::EnterpriseAssertionSigner;
use crate::mcp::transport::McpError;
use async_trait::async_trait;
use base64::Engine;
use ring::rand::SystemRandom;
use ring::signature::{
    ECDSA_P256_SHA256_FIXED_SIGNING, ECDSA_P384_SHA384_FIXED_SIGNING, EcdsaKeyPair,
    RSA_PKCS1_SHA256, RSA_PKCS1_SHA384, RSA_PKCS1_SHA512, RSA_PSS_SHA256, RSA_PSS_SHA384,
    RSA_PSS_SHA512, RsaEncoding, RsaKeyPair,
};
use serde_json::Value;

/// The algorithms a held key can sign with ([`EnterprisePrivateKey::algorithms`] says which of
/// them a given key fits).
pub const ENTERPRISE_PRIVATE_KEY_ALGORITHMS: [&str; 9] = [
    "ES256", "ES384", "ES512", "RS256", "RS384", "RS512", "PS256", "PS384", "PS512",
];

enum Key {
    P256(EcdsaKeyPair),
    P384(EcdsaKeyPair),
    P521(Box<p521::ecdsa::SigningKey>),
    Rsa(Box<RsaKeyPair>),
}

/// The object identifiers of the curves, DER-encoded (the content of an OBJECT IDENTIFIER).
const OID_EC_PUBLIC_KEY: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01];
const OID_P256: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07];
const OID_P384: &[u8] = &[0x2b, 0x81, 0x04, 0x00, 0x22];

/// One DER element: its tag, its length, its content.
fn der(tag: u8, content: &[u8]) -> Vec<u8> {
    let mut out = vec![tag];
    let n = content.len();
    if n < 0x80 {
        out.push(n as u8);
    } else {
        let bytes: Vec<u8> = n
            .to_be_bytes()
            .into_iter()
            .skip_while(|b| *b == 0)
            .collect();
        out.push(0x80 | bytes.len() as u8);
        out.extend(bytes);
    }
    out.extend_from_slice(content);
    out
}

/// A SEC1 `ECPrivateKey` as the PKCS#8 `PrivateKeyInfo` of the curve `oid` (what `ring` reads;
/// `ring` checks the key's own curve, if it names one, against it).
fn sec1_as_pkcs8(sec1: &[u8], oid: &[u8]) -> Vec<u8> {
    let algorithm = der(
        0x30,
        &[der(0x06, OID_EC_PUBLIC_KEY), der(0x06, oid)].concat(),
    );
    der(
        0x30,
        &[der(0x02, &[0]), algorithm, der(0x04, sec1)].concat(),
    )
}

/// The signing key of a P-521 secret key (checked against its public key, when the encoding
/// carried one, by the parser).
fn p521_key(secret: &p521::SecretKey) -> Result<p521::ecdsa::SigningKey, McpError> {
    p521::ecdsa::SigningKey::from_bytes(&secret.to_bytes())
        .map_err(|_| refused("is not a usable EC P-521 private key"))
}

/// The label and the DER body of a PEM block, or `None` when it is no PEM.
fn pem_block(pem: &str) -> Option<(String, String, Vec<u8>)> {
    let text = pem.trim();
    let rest = text.strip_prefix("-----BEGIN ")?;
    let (label, rest) = rest.split_once("-----")?;
    let body = rest.strip_suffix(&format!("-----END {label}-----"))?;
    let body: String = body.split_whitespace().collect();
    let der = base64::engine::general_purpose::STANDARD
        .decode(&body)
        .ok()?;
    Some((label.to_string(), body, der))
}

/// A private key for client assertions. Built from a JWK ([`EnterprisePrivateKey::from_jwk`])
/// or PKCS#8 PEM ([`EnterprisePrivateKey::from_pkcs8_pem`]); given to
/// `EnterpriseClientCredential.signer`.
pub struct EnterprisePrivateKey {
    key: Key,
    /// The private strings it was built from: what the provider strikes out of errors and logs.
    secrets: Vec<String>,
}

fn refused(why: &str) -> McpError {
    // Fixed words only: the underlying error, or the value, may describe the key.
    McpError::Config(format!("Enterprise MCP authorization: privateKey {why}"))
}

fn b64url(value: Option<&Value>) -> Option<Vec<u8>> {
    let text = value?.as_str()?;
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(text.trim_end_matches('='))
        .ok()
        .filter(|b| !b.is_empty())
}

/// A big-endian number without leading zero bytes (how `ring` takes an RSA component).
fn positive(bytes: &[u8]) -> &[u8] {
    let zeros = bytes.iter().take_while(|b| **b == 0).count();
    &bytes[zeros.min(bytes.len().saturating_sub(1))..]
}

impl EnterprisePrivateKey {
    /// From a private JWK: `kty` `EC` (`crv` `P-256` or `P-384`, with `d`, `x`, `y`) or `RSA`
    /// (with `n`, `e`, `d`, `p`, `q`, `dp`, `dq`, `qi`).
    pub fn from_jwk(jwk: &Value) -> Result<Self, McpError> {
        let member = |name: &str| b64url(jwk.get(name));
        if jwk
            .get("d")
            .and_then(Value::as_str)
            .is_none_or(str::is_empty)
        {
            return Err(refused("is not a private key (a JWK without \"d\")"));
        }
        let secrets = ["d", "p", "q", "dp", "dq", "qi", "k"]
            .iter()
            .filter_map(|m| jwk.get(*m).and_then(Value::as_str))
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect();
        let malformed = || refused("is not a usable JWK for its key type");
        let key = match jwk.get("kty").and_then(Value::as_str) {
            Some("EC") => {
                let (d, x, y) = (
                    member("d").ok_or_else(malformed)?,
                    member("x").ok_or_else(malformed)?,
                    member("y").ok_or_else(malformed)?,
                );
                let public = [&[4u8][..], &x, &y].concat();
                let rng = SystemRandom::new();
                // `ring` checks that the public point belongs to the private scalar.
                match jwk.get("crv").and_then(Value::as_str) {
                    Some("P-256") => Key::P256(
                        EcdsaKeyPair::from_private_key_and_public_key(
                            &ECDSA_P256_SHA256_FIXED_SIGNING,
                            &d,
                            &public,
                            &rng,
                        )
                        .map_err(|_| malformed())?,
                    ),
                    Some("P-384") => Key::P384(
                        EcdsaKeyPair::from_private_key_and_public_key(
                            &ECDSA_P384_SHA384_FIXED_SIGNING,
                            &d,
                            &public,
                            &rng,
                        )
                        .map_err(|_| malformed())?,
                    ),
                    Some("P-521") => {
                        let key =
                            p521::ecdsa::SigningKey::from_slice(&d).map_err(|_| malformed())?;
                        // As `ring` does: the public point must be the private scalar's.
                        let point = p521::ecdsa::VerifyingKey::from(&key).to_encoded_point(false);
                        if point.as_bytes() != public.as_slice() {
                            return Err(malformed());
                        }
                        Key::P521(Box::new(key))
                    }
                    _ => {
                        return Err(refused(
                            "has a curve this crate does not sign with (P-256, P-384, P-521)",
                        ));
                    }
                }
            }
            Some("RSA") => {
                let part = |name: &str| member(name).ok_or_else(malformed);
                let (n, e, d) = (part("n")?, part("e")?, part("d")?);
                let (p, q, dp, dq, qi) = (
                    part("p")?,
                    part("q")?,
                    part("dp")?,
                    part("dq")?,
                    part("qi")?,
                );
                let components = ring::rsa::KeyPairComponents {
                    public_key: ring::rsa::PublicKeyComponents {
                        n: positive(&n),
                        e: positive(&e),
                    },
                    d: positive(&d),
                    p: positive(&p),
                    q: positive(&q),
                    dP: positive(&dp),
                    dQ: positive(&dq),
                    qInv: positive(&qi),
                };
                Key::Rsa(Box::new(
                    RsaKeyPair::from_components(&components).map_err(|_| malformed())?,
                ))
            }
            _ => {
                return Err(refused(
                    "has a key type this crate does not sign with (EC, RSA)",
                ));
            }
        };
        Ok(EnterprisePrivateKey { key, secrets })
    }

    /// From PKCS#8 PEM (`-----BEGIN PRIVATE KEY-----`): an EC P-256, P-384 or P-521 key, or an
    /// RSA key. Any other PEM is refused ([`EnterprisePrivateKey::from_pem`] reads them all).
    pub fn from_pkcs8_pem(pem: &str) -> Result<Self, McpError> {
        match pem_block(pem) {
            Some((label, ..)) if label == "PRIVATE KEY" => Self::from_pem(pem),
            _ => Err(refused("is not PKCS#8 PEM (-----BEGIN PRIVATE KEY-----)")),
        }
    }

    /// From PEM, as `node:crypto` reads a private key: PKCS#8 (`PRIVATE KEY`: EC P-256, P-384,
    /// P-521 or RSA), SEC1 (`EC PRIVATE KEY`: P-256, P-384 or P-521) or PKCS#1 (`RSA PRIVATE
    /// KEY`). An encrypted key, a public key or anything else is refused.
    pub fn from_pem(pem: &str) -> Result<Self, McpError> {
        let not_pem = || {
            refused(
                "is not a private key in PEM (PKCS#8, SEC1 \"EC PRIVATE KEY\" or PKCS#1 \"RSA PRIVATE KEY\")",
            )
        };
        let (label, body, der) = pem_block(pem).ok_or_else(not_pem)?;
        let rng = SystemRandom::new();
        let key = match label.as_str() {
            "PRIVATE KEY" => {
                use p521::pkcs8::DecodePrivateKey;
                if let Ok(k) =
                    EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &der, &rng)
                {
                    Key::P256(k)
                } else if let Ok(k) =
                    EcdsaKeyPair::from_pkcs8(&ECDSA_P384_SHA384_FIXED_SIGNING, &der, &rng)
                {
                    Key::P384(k)
                } else if let Ok(k) = p521::SecretKey::from_pkcs8_der(&der) {
                    Key::P521(Box::new(p521_key(&k)?))
                } else if let Ok(k) = RsaKeyPair::from_pkcs8(&der) {
                    Key::Rsa(Box::new(k))
                } else {
                    return Err(refused(
                        "is not an EC P-256, P-384, P-521 or RSA private key in PKCS#8",
                    ));
                }
            }
            "EC PRIVATE KEY" => {
                if let Ok(k) = EcdsaKeyPair::from_pkcs8(
                    &ECDSA_P256_SHA256_FIXED_SIGNING,
                    &sec1_as_pkcs8(&der, OID_P256),
                    &rng,
                ) {
                    Key::P256(k)
                } else if let Ok(k) = EcdsaKeyPair::from_pkcs8(
                    &ECDSA_P384_SHA384_FIXED_SIGNING,
                    &sec1_as_pkcs8(&der, OID_P384),
                    &rng,
                ) {
                    Key::P384(k)
                } else if let Ok(k) = p521::SecretKey::from_sec1_der(&der) {
                    Key::P521(Box::new(p521_key(&k)?))
                } else {
                    return Err(refused(
                        "is not an EC P-256, P-384 or P-521 private key in SEC1",
                    ));
                }
            }
            "RSA PRIVATE KEY" => Key::Rsa(Box::new(
                RsaKeyPair::from_der(&der)
                    .map_err(|_| refused("is not an RSA private key in PKCS#1"))?,
            )),
            _ => return Err(not_pem()),
        };
        Ok(EnterprisePrivateKey {
            key,
            secrets: vec![pem.to_string(), body],
        })
    }

    /// The algorithms this key is a key for.
    pub fn algorithms(&self) -> &'static [&'static str] {
        match self.key {
            Key::P256(_) => &["ES256"],
            Key::P384(_) => &["ES384"],
            Key::P521(_) => &["ES512"],
            Key::Rsa(_) => &["RS256", "RS384", "RS512", "PS256", "PS384", "PS512"],
        }
    }
}

// Nothing of the key: its kind only.
impl std::fmt::Debug for EnterprisePrivateKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self.key {
            Key::P256(_) => "EnterprisePrivateKey(EC P-256)",
            Key::P384(_) => "EnterprisePrivateKey(EC P-384)",
            Key::P521(_) => "EnterprisePrivateKey(EC P-521)",
            Key::Rsa(_) => "EnterprisePrivateKey(RSA)",
        })
    }
}

#[async_trait]
impl EnterpriseAssertionSigner for EnterprisePrivateKey {
    async fn sign(&self, algorithm: &str, input: &[u8]) -> Result<Vec<u8>, String> {
        // Without this check an RSA key would sign happily, under the wrong name.
        if !self.algorithms().contains(&algorithm) {
            return Err("key does not fit the algorithm".into());
        }
        let rng = SystemRandom::new();
        let failed = |_| "the key could not sign".to_string();
        match &self.key {
            // The fixed-size `r || s` a JWS carries.
            Key::P256(k) | Key::P384(k) => {
                Ok(k.sign(&rng, input).map_err(failed)?.as_ref().to_vec())
            }
            // SHA-512 over the input, `r || s` of 66 bytes each.
            Key::P521(k) => {
                use p521::ecdsa::signature::Signer;
                let signature: p521::ecdsa::Signature = k
                    .try_sign(input)
                    .map_err(|_| "the key could not sign".to_string())?;
                Ok(signature.to_bytes().to_vec())
            }
            Key::Rsa(k) => {
                let encoding: &'static dyn RsaEncoding = match algorithm {
                    "RS256" => &RSA_PKCS1_SHA256,
                    "RS384" => &RSA_PKCS1_SHA384,
                    "RS512" => &RSA_PKCS1_SHA512,
                    "PS256" => &RSA_PSS_SHA256,
                    "PS384" => &RSA_PSS_SHA384,
                    _ => &RSA_PSS_SHA512,
                };
                let mut signature = vec![0u8; k.public().modulus_len()];
                k.sign(encoding, &rng, input, &mut signature)
                    .map_err(failed)?;
                Ok(signature)
            }
        }
    }

    fn secrets(&self) -> Vec<String> {
        self.secrets.clone()
    }
}
