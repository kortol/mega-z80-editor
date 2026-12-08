/* Compiler-private binary32 implementation. No floating C bootstrap required. */
#include <mz80_numeric.h>
#define F32_DECIMAL_BYTES 64
int mz80_f32_zero(char *out, int count);
int mz80_f32_copy(char *out, const char *in, int count);
int mz80_f32_any(const char *in, int count);
int mz80_f32_bit(const char *in, int count, int bit);
int mz80_f32_set(char *out, int bit);
int mz80_f32_shift(char *value, int count);
int mz80_f32_order(const char *left, const char *right, int count);
int mz80_f32_sum(char *out, const char *left, const char *right, int count);
int mz80_f32_difference(char *out, const char *left, const char *right, int count);
int mz80_f32_exponent(const char *in);
int mz80_f32_kind(const char *in);
int mz80_f32_unpack(char *mantissa, const char *in);
int mz80_f32_pack(char *out, const char *magnitude, int count, int scale, int negative, int sticky);
int mz80_f32_special(char *out, const char *left, const char *right, int operation);
int mz80_f32_decimal_mul(char *value, int factor, int add);
int mz80_f32_decimal_high(const char *value);
int mz80_f32_decimal_ratio(char *out, char *numerator, char *denominator, int scale, int negative, int sticky);
