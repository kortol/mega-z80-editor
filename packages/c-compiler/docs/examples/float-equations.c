/* F1 Slice 2, both TS ABIs, CP/M lite + runtime feature float.
 * Solve 2*x + y = 5.25, x - y = -0.75.
 * Globals contain x=1.5 and y=2.25; decimal output arrives in Slice 3.
 */
#include <stdio.h>
#include <mz80_float.h>
float a11 = 2.0f;
float a12 = 1.0f;
float a21 = 1.0f;
float a22 = -1.0f;
float b1 = 5.25f;
float b2 = -0.75f;
float x;
float y;
int main(void) {
    float determinant;
    determinant = a11 * a22 - a12 * a21;
    if (determinant == 0.0f) {
        puts("SINGULAR");
        return 1;
    }
    x = (b1 * a22 - a12 * b2) / determinant;
    y = (a11 * b2 - b1 * a21) / determinant;
    if (x != 1.5f || y != 2.25f) {
        puts("FAILED");
        return 1;
    }
    puts("EQUATIONS OK");
    return 0;
}
