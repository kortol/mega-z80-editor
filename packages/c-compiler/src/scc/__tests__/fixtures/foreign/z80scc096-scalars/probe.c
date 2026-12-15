extern int shared;
int scdata;
scpair(a,b,c) int a,b,c; { return a+a+a+a+b+b+c; }
scbyte(c) char c; { return c; }
scword(x) int x; { return x; }
scread(p) int *p; { return *p; }
scwrite(p,x) int *p; int x; { *p=x; return x; }
scset(x) int x; { scdata=x; shared=x+1; return shared; }
