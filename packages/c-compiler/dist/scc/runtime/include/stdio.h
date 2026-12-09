#ifndef MZ80_STDIO_H
#define MZ80_STDIO_H
int getchar(void);
int putchar(int ch);
#ifdef MZ80_INTEGER_C89_16
int puts(const char *text);
#else
int puts(char *text);
#endif
#ifdef MZ80_RUNTIME_FULL
#ifdef MZ80_INTEGER_C89_16
int printf(const char *format, ...);
int sprintf(char *buffer, const char *format, ...);
#else
int printf(char *format, ...);
int sprintf(char *buffer, char *format, ...);
#endif
#endif
#endif
