#ifndef MZ80_FLOAT_H
#define MZ80_FLOAT_H
#ifndef MZ80_FEATURE_FLOAT
#error Select runtime feature float before including mz80_float.h
#endif
/* Binary32 storage, typed calls, C arithmetic and pointer-based decimal I/O.
 * Compiler-private helper prototypes are intentionally not public C APIs. */
#define MZ80_FLOAT_ABI_VERSION 1
#define MZ80_FLOAT_STORAGE_BYTES 4
#include <mz80_numeric.h>
#define MZ80_FLOAT_PARSE_MAX_CHARS 4096
#define MZ80_FLOAT_FORMAT_CAPACITY 16
int mz80_f32_v1_parse(float *out, const char *text);
int mz80_f32_v1_format(char *out, int capacity, const float *value);
#endif
