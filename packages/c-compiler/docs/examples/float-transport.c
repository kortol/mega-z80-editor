/* F1 Slice 1: storage and typed calls; arithmetic/formatting arrive later.
 * Select --runtime-feature float. Works with both TS ABIs and lite/full.
 * CP/M output: 4 bytes
 */
#include <stdio.h>
#include <mz80_float.h>

float original = 1.25f;
float result;

float copy_float(float value) {
    float temporary;
    temporary = value;
    return temporary;
}

int main(void) {
    result = copy_float(original);
    putchar(sizeof(result) + 48);
    puts(" bytes");
    return 0;
}
