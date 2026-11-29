// generate_image's reference pictures (`media.fitReference`): a photo of the workspace over what
// the image provider takes (over 4096 px, over 8 MiB) is decoded, scaled and encoded in this Web
// Worker - the core's entry serves `fitReferenceImage` by itself. One worker per picture; the
// agent terminates it when it has answered or at its time bound. The file itself is never changed.
import '@dudko.dev/agent-web/fit-reference-worker'
