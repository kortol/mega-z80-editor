/* CP/M lite/full, runtime.features=["float"], either TS ABI.
 * Partial-pivot Gauss-Jordan elimination, with original-equation residuals.
 * Static arrays also permit the non-reentrant ts-static-frame ABI.
 * Binary32 has about seven decimal digits; this is not a condition estimator.
 * A tiny nonzero pivot in an ill-conditioned system needs application-specific
 * scaling/tolerances. This example rejects exact zero pivots only.
 */
#include <stdio.h>
#include <mz80_float.h>
float original[3][4]={{4.0f,1.0f,1.0f,9.0f},{1.0f,5.0f,1.0f,14.0f},{1.0f,1.0f,6.0f,21.0f}};
float matrix[3][4];
float solution[3];
char text[MZ80_FLOAT_FORMAT_CAPACITY];
int passed;
float absolute(float value) {
    if(value<0.0f) return -value;
    return value;
}
int solve(void) {
    int row;int column;int best;int remaining;int j;
    float pivot;float factor;float temporary;
    row=3;
    while(row) {
        row--;j=4;
        while(j) {j--;matrix[row][j]=original[row][j];}
    }
    column=0;remaining=3;
    while(remaining) {
        best=column;row=column+1;j=remaining-1;
        while(j) {
            if(absolute(matrix[row][column])>absolute(matrix[best][column])) best=row;
            row++;j--;
        }
        pivot=matrix[best][column];
        if(pivot==0.0f) return 0;
        if(best-column) {
            j=4;
            while(j) {
                j--;temporary=matrix[column][j];
                matrix[column][j]=matrix[best][j];matrix[best][j]=temporary;
            }
        }
        j=4;
        while(j) {j--;matrix[column][j]=matrix[column][j]/pivot;}
        row=3;
        while(row) {
            row--;
            if(row-column) {
                factor=matrix[row][column];j=4;
                while(j) {j--;matrix[row][j]=matrix[row][j]-factor*matrix[column][j];}
            }
        }
        column++;remaining--;
    }
    row=3;
    while(row) {row--;solution[row]=matrix[row][3];}
    return 1;
}
int residual_ok(void) {
    int row;float residual;
    row=3;
    while(row) {
        row--;
        residual=original[row][0]*solution[0]+original[row][1]*solution[1]+original[row][2]*solution[2]-original[row][3];
        if(absolute(residual)>0.00001f) return 0;
    }
    return 1;
}
int main(void) {
    int j;float temporary;
    if(solve()-1 || residual_ok()-1) return 1;
    if(absolute(solution[0]-1.0f)>0.00001f || absolute(solution[1]-2.0f)>0.00001f || absolute(solution[2]-3.0f)>0.00001f) return 1;
    passed=1;j=0;
    /* Print each solution using the public pointer-based formatting API. */
    if(mz80_f32_v1_format(text,MZ80_FLOAT_FORMAT_CAPACITY,&solution[0])) return 1;
    puts(text);
    if(mz80_f32_v1_format(text,MZ80_FLOAT_FORMAT_CAPACITY,&solution[1])) return 1;
    puts(text);
    if(mz80_f32_v1_format(text,MZ80_FLOAT_FORMAT_CAPACITY,&solution[2])) return 1;
    puts(text);
    j=4;
    while(j) {j--;temporary=original[0][j];original[0][j]=original[1][j];original[1][j]=temporary;}
    if(solve()-1 || residual_ok()-1) return 1;
    passed=2;puts("PIVOT OK");
    j=4;
    while(j) {j--;original[1][j]=original[0][j];}
    if(solve()) return 1;
    passed=3;puts("SINGULAR OK");
    return 0;
}
