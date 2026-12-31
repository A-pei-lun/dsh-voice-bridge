#pragma once
#include "transcribe.h"

/* Local extension to transcribe.cpp fcdf11ce, cdecl. Serialize calls per model.
 * The GGUF is unchanged. This does not change the upstream stream vtable. */
#ifdef __cplusplus
extern "C" {
#endif

/* Begin a new utterance or discard a cancelled one. */
TRANSCRIBE_API int qvoice_stream_reset(struct transcribe_session * session);

/* Only new 16 kHz mono float samples, normalized to [-1, 1]. The accumulated
 * utterance is limited to 30 s. A final call may pass NULL, 0 after a preview.
 * On success, copy transcribe_full_text(session) before the next call. Each
 * interim result replaces the previous hypothesis, not a text append. */
TRANSCRIBE_API int qvoice_stream_feed(struct transcribe_session *          session,
                                      const float *                        delta,
                                      int                                  n,
                                      bool                                 final,
                                      const struct transcribe_run_params * params);

/* out must have capacity >= 6 ints. Returns the transcribe status code.
 * Values: samples, previews, conv reused, conv computed, projected windows
 * reused, projected windows computed. Counters survive final until reset. */
TRANSCRIBE_API int qvoice_stream_stats(struct transcribe_session * session, int * out, int capacity);

#ifdef __cplusplus
}
#endif
