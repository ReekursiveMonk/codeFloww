/*
 * Linked into every C and C++ program CodeFlow records (never shown in it).
 *
 * C does not keep the length of an array made with malloc or new[], so a
 * debugger alone sees an address and nothing more. The linker sends the
 * program's own allocation calls here (--wrap); each one calls the real
 * function and notes the address, the size asked for and which call it was
 * (`new T` makes one object, `new T[n]` an array). gdb_tracer.py reads
 * the notes from memory. The program's behaviour is unchanged.
 */
#include <stddef.h>

#define MAX_BLOCKS 4096

enum { FROM_MALLOC = 0, FROM_NEW = 1, FROM_NEW_ARRAY = 2 };

struct codeflow_block { void *address; size_t size; size_t kind; };
struct codeflow_block codeflow_blocks[MAX_BLOCKS];
unsigned long codeflow_block_count = 0;

static void *note(void *p, size_t size, size_t kind) {
    if (p && codeflow_block_count < MAX_BLOCKS) {
        codeflow_blocks[codeflow_block_count].address = p;
        codeflow_blocks[codeflow_block_count].size = size;
        codeflow_blocks[codeflow_block_count].kind = kind;
        codeflow_block_count++;
    }
    return p;
}

static void forget(void *p) {
    for (unsigned long i = codeflow_block_count; p && i-- > 0;) {
        if (codeflow_blocks[i].address == p) {
            codeflow_blocks[i] = codeflow_blocks[--codeflow_block_count];
            return;
        }
    }
}

void *__real_malloc(size_t);
void *__real_calloc(size_t, size_t);
void *__real_realloc(void *, size_t);
void __real_free(void *);

void *__wrap_malloc(size_t n) { return note(__real_malloc(n), n, FROM_MALLOC); }
void *__wrap_calloc(size_t n, size_t size) { return note(__real_calloc(n, size), n * size, FROM_MALLOC); }
void *__wrap_realloc(void *p, size_t n) {
    void *q = __real_realloc(p, n);
    if (q || n == 0) forget(p);
    return note(q, n, FROM_MALLOC);
}
void __wrap_free(void *p) { forget(p); __real_free(p); }

#ifdef CODEFLOW_CPP
/* C++ only: operator new and delete, by their compiled names. */
#define NEW(name, kind) \
    extern void *__real_##name(size_t); \
    void *__wrap_##name(size_t n) { return note(__real_##name(n), n, kind); }
#define DELETE(name) \
    extern void __real_##name(void *); \
    void __wrap_##name(void *p) { forget(p); __real_##name(p); }
#define DELETE_SIZED(name) \
    extern void __real_##name(void *, size_t); \
    void __wrap_##name(void *p, size_t n) { forget(p); __real_##name(p, n); }

NEW(_Znam, FROM_NEW_ARRAY)
NEW(_Znwm, FROM_NEW)
DELETE(_ZdaPv)
DELETE(_ZdlPv)
DELETE_SIZED(_ZdaPvm)
DELETE_SIZED(_ZdlPvm)
#endif
