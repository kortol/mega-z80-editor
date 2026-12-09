#ifndef MZ80_STRING_H
#define MZ80_STRING_H
#include <stddef.h>
#ifdef MZ80_INTEGER_C89_16
int memcmp(const void *left, const void *right, size_t count);
void *memcpy(void *destination, const void *source, size_t count);
void *memmove(void *destination, const void *source, size_t count);
void *memset(void *destination, int value, size_t count);
int strcmp(const char *left, const char *right);
int strcoll(const char *left, const char *right);
size_t strxfrm(char *destination, const char *source, size_t count);
char *strcat(char *destination, const char *source);
char *strncat(char *destination, const char *source, size_t count);
char *strcpy(char *destination, const char *source);
char *strchr(const char *text, int ch);
int strncmp(const char *left, const char *right, size_t count);
char *strncpy(char *destination, const char *source, size_t count);
char *strrchr(const char *text, int ch);
char *strpbrk(const char *text, const char *accept);
size_t strspn(const char *text, const char *accept);
size_t strcspn(const char *text, const char *reject);
char *strstr(const char *haystack, const char *needle);
char *strtok(char *text, const char *delimiters);
size_t strlen(const char *text);
#else
int memcmp(char *left, char *right, int count);
char *memcpy(char *destination, char *source, int count);
char *memmove(char *destination, char *source, int count);
char *memset(char *destination, int value, int count);
int strcmp(char *left, char *right);
int strcoll(char *left, char *right);
int strxfrm(char *destination, char *source, int count);
char *strcat(char *destination, char *source);
char *strncat(char *destination, char *source, int count);
char *strcpy(char *destination, char *source);
char *strchr(char *text, int ch);
int strncmp(char *left, char *right, int count);
char *strncpy(char *destination, char *source, int count);
char *strrchr(char *text, int ch);
char *strpbrk(char *text, char *accept);
int strspn(char *text, char *accept);
int strcspn(char *text, char *reject);
char *strstr(char *haystack, char *needle);
char *strtok(char *text, char *delimiters);
int strlen(char *text);
#endif
#endif
