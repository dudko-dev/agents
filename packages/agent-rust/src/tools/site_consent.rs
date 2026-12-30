//! `egress.ask`: a site that is not on the allow list is put to the person instead of refused
//! (the port of the cores' `site-consent.ts`). This module holds what is not about URLs
//! (`safe_fetch` judges those) nor about the handler (`approval` asks): the mark of a tool that
//! asks for sites, and one run's answers - one question per site at a time, a "No" kept for the
//! run, no more questions after a few of them.

use crate::error::{Error, Result};
use crate::tools::approval::McpSkillAnswer;
use crate::tools::wait_clock::WaitClock;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::sync::{Arc, Mutex};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

/// The site a question is about (`ToolApprovalRequest::site`), from the validated URL.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EgressSite {
    /// The host as it is connected to (a name in other scripts as punycode).
    pub host: String,
    /// The full address that would be requested (no fragment).
    pub url: String,
}

/// What a tool that asks for sites carries (`web_fetch` under `egress.ask`).
#[derive(Clone)]
pub(crate) struct SiteConsent {
    /// The question a call needs, or `None`: the policy alone decides it (allowed, or refused
    /// without asking).
    pub(crate) question: Arc<dyn Fn(&Value) -> Option<EgressSite> + Send + Sync>,
    /// "Always": this host, exactly, for the agent's life; the app is told.
    pub(crate) allow: Arc<dyn Fn(&str) + Send + Sync>,
}

/// What was answered for one call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum SiteVerdict {
    Granted(EgressSite),
    /// The error the call fails with.
    Refused(String),
}

/// How an open question ended.
#[derive(Debug, Clone, PartialEq, Eq)]
enum SiteAnswer {
    Always,
    Once,
    No,
    /// Nobody answered (the time limit, a handler that failed).
    Nobody(String),
    /// The asking call was stopped: a call still waiting asks for itself.
    Stopped,
}

#[derive(Default)]
struct Refusals {
    /// Hosts a person said no to: not asked again in this run.
    refused: HashSet<String>,
    /// How many times a person said no.
    declined: u32,
}

type Open = (String, watch::Receiver<Option<SiteAnswer>>);

/// One run's answers about sites, shared with the runs it starts.
#[derive(Default)]
pub(crate) struct SiteRun {
    refusals: Arc<Mutex<Refusals>>,
    /// The questions open now, by host: the address asked about, and its answer to come.
    pending: Mutex<HashMap<String, Open>>,
}

impl SiteRun {
    /// The same refusals, and no question shared (`persistence.journal`: each call asks its own,
    /// so that a parked one gets its own answer back).
    pub(crate) fn unshared(&self) -> SiteRun {
        SiteRun {
            refusals: self.refusals.clone(),
            pending: Mutex::default(),
        }
    }
}

/// After this many "No"s a run asks about no more sites.
pub(crate) const MAX_SITE_REFUSALS: u32 = 3;

const CARRY_ON: &str = "Continue without it, or report what is blocked.";

// The open question of one host: its waiters are told how it ended, however it ends.
struct Asking<'a> {
    run: &'a SiteRun,
    host: String,
    tx: watch::Sender<Option<SiteAnswer>>,
    answer: SiteAnswer,
}

impl Drop for Asking<'_> {
    fn drop(&mut self) {
        self.run.pending.lock().unwrap().remove(&self.host);
        self.tx.send_replace(Some(self.answer.clone()));
    }
}

/// Settle the site of one call. The verdict is `None` when the call needs no question; the flag
/// says that this call's own question was shown, so its answer is the answer to the call too.
/// `ask` puts the question to the person; it fails only when the run was stopped or parks.
pub(crate) async fn settle_site<A, F>(
    run: &SiteRun,
    consent: &SiteConsent,
    input: &Value,
    cancel: &CancellationToken,
    clock: &WaitClock,
    ask: A,
) -> Result<(Option<SiteVerdict>, bool)>
where
    A: Fn(EgressSite) -> F,
    F: Future<Output = Result<McpSkillAnswer>>,
{
    let refuse = |why: String, asked: bool| Ok((Some(SiteVerdict::Refused(why)), asked));
    loop {
        if cancel.is_cancelled() {
            return Err(Error::aborted());
        }
        let Some(site) = (consent.question)(input) else {
            return Ok((None, false));
        };
        let host = site.host.clone();
        let declined = {
            let refusals = run.refusals.lock().unwrap();
            if refusals.refused.contains(&host) {
                return refuse(
                    format!(
                        "egress denied: the person already declined {host} in this run. Do not retry it. {CARRY_ON}"
                    ),
                    false,
                );
            }
            refusals.declined
        };
        // One question per site at a time: the calls of the same address share its answer, a
        // call of another address of the site asks about its own once "Once" was answered.
        let (tx, rx) = watch::channel(None);
        let open = {
            let mut pending = run.pending.lock().unwrap();
            let open = pending.get(&host).cloned();
            if open.is_none() && declined < MAX_SITE_REFUSALS {
                pending.insert(host.clone(), (site.url.clone(), rx));
            }
            open
        };
        if let Some((url, mut answered)) = open {
            let resume = clock.pause();
            let answer = tokio::select! {
                biased;
                _ = cancel.cancelled() => return Err(Error::aborted()),
                answer = answered.wait_for(Option::is_some) => {
                    answer.ok().and_then(|a| a.clone()).unwrap_or(SiteAnswer::Stopped)
                }
            };
            drop(resume);
            match answer {
                SiteAnswer::Once if url == site.url => {
                    return Ok((Some(SiteVerdict::Granted(site)), false));
                }
                SiteAnswer::Nobody(why) => return refuse(why, false),
                _ => continue,
            }
        }
        if declined >= MAX_SITE_REFUSALS {
            return refuse(
                format!(
                    "egress denied: {host} is not on the allow list, and the person declined {declined} sites in this run: no more are asked about. {CARRY_ON}"
                ),
                false,
            );
        }
        let mut asking = Asking {
            run,
            host: host.clone(),
            tx,
            answer: SiteAnswer::Stopped,
        };
        let decision = ask(site.clone()).await?;
        if decision.approved {
            if decision.remember {
                (consent.allow)(&host);
                asking.answer = SiteAnswer::Always;
            } else {
                asking.answer = SiteAnswer::Once;
            }
            return Ok((Some(SiteVerdict::Granted(site)), true));
        }
        let why = decision
            .reason
            .filter(|r| !r.is_empty())
            .map(|r| format!(": {r}"))
            .unwrap_or_default();
        if decision.by == "person" {
            {
                let mut refusals = run.refusals.lock().unwrap();
                refusals.refused.insert(host.clone());
                refusals.declined += 1;
            }
            asking.answer = SiteAnswer::No;
            return refuse(
                format!(
                    "egress denied: the person declined {host}{why}. Do not retry this address in this run. {CARRY_ON}"
                ),
                true,
            );
        }
        let refused = if decision.by == "no-handler" {
            format!(
                "egress denied: {host} is not on the allow list, and there is nobody to ask. {CARRY_ON}"
            )
        } else {
            format!(
                "egress denied: {host} is not on the allow list, and the question about it got no answer{why}. {CARRY_ON}"
            )
        };
        asking.answer = SiteAnswer::Nobody(refused.clone());
        return refuse(refused, true);
    }
}
