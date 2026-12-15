extern int shared;
extern int cells[];
int extdata;
int extarr[3];
int *extptr;
extzero() { return 321; }
extshare(x) int x; {
 extarr[0]=x;
 extdata=123;
 extptr=&extdata;
 shared=shared+x;
 cells[1]=x+1;
 return shared+cells[1];
}
exttw(cb,x) int *cb; int x; {
 int a,b;
 a=cb(x);
 b=cb(x+1);
 return a+b;
}
extplus(x) int x; { return x+3; }
extfin(cb,x) int *cb; int x; { return ts_fun(cb,x); }
extpeek() { return ts_cb(511); }
