#ifndef MZ80_STDLIB_H
#define MZ80_STDLIB_H
#include <stddef.h>

#ifdef MZ80_RUNTIME_FULL
#define EXIT_SUCCESS 0
#define EXIT_FAILURE 1
int abs(int value);
#ifdef MZ80_INTEGER_C89_16
int atoi(const char *text);
#else
int atoi(char *text);
#endif
void exit(int status);
int rand(void);
void srand(int seed);
void *malloc(size_t bytes);
void free(void *pointer);
void *calloc(size_t count, size_t bytes);
void *realloc(void *pointer, size_t bytes);
#define MZ80_SEARCH_MAX_BYTES 32767
#define MZ80_HEAP_MAX_BYTES 32767
void qsort(void *base, size_t count, size_t width, int (*compare)(const void *, const void *));
void *bsearch(const void *key, const void *base, size_t count, size_t width, int (*compare)(const void *, const void *));
#endif

#endif
