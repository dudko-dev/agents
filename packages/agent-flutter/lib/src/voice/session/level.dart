// What a level meter shows of a loudness: a port of agent-web-ui's `voice/level.ts`.

import 'dart:math' as math;

/// 0 to 1: -60 dBFS and below is nothing, -10 is full.
double levelOfDb(num db) => ((db + 60) / 50).clamp(0, 1).toDouble();

/// The same of the root mean square of samples in -1..1.
double levelOfRms(num rms) => levelOfDb(dbOfRms(rms));

/// The loudness of samples in -1..1, in dBFS, from their root mean square.
double dbOfRms(num rms) => 20 * math.log(rms + 1e-10) / math.ln10;
