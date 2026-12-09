#ifndef MZ80_STDDEF_H
#define MZ80_STDDEF_H

#ifdef MZ80_INTEGER_C89_16
typedef unsigned int size_t;
#else
typedef int size_t;
#endif
#define NULL 0

#endif
