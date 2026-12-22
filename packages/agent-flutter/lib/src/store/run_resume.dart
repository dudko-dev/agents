// Whether a stored run is one a resume can continue.
//
// One rule for every place that says "resumable" (the port-backed run store, the move of the old
// database, the sembast store the app used before): the one the core applies when a resume starts
// (`resolveResume` of `dudko_agent`, `resumableOf` / `resolveResume` of the TS core): the run is not
// complete, it has steps left - or is a run of the Orchestrator mode, whose graph carries on with
// none left - and its attempt is a whole number from 1 (or none yet). A run that is listed as
// resumable and refused when it is resumed is the one thing a person must never be offered.
import 'package:dudko_agent/dudko_agent.dart' show RunSnapshot;

bool runCanResume(RunSnapshot s) =>
    s.status != 'complete' &&
    (s.remaining.isNotEmpty || s.orchestrator != null) &&
    (s.attempt == null || s.attempt! >= 1);
