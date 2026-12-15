extpair(a,b,c) int a,b,c; { return a+a+a+a+b+b+c; }
extbyte(c) char c; { return c; }
extword(x) int x; { return x; }
extread(p) int *p; { return *p; }
extwrite(p,x) int *p; int x; { *p=x; return x; }
extcall(x) int x; { return ts_cb(x); }
extind(cb,x) int *cb; int x; { return cb(x); }
extarith(a,b,op) int a,b,op; {
 switch(op) {
 case 0: return a+b;
 case 1: return a-b;
 case 2: return a*b;
 case 3: return a/b;
 case 4: return a%b;
 case 5: return a&b;
 case 6: return a|b;
 case 7: return a^b;
 case 8: return a<<b;
 case 9: return a>>b;
 }
 return 99;
}
extcmp(a,b,op) int a,b,op; {
 if(op==0) return a==b;
 if(op==1) return a!=b;
 if(op==2) return a<b;
 if(op==3) return a<=b;
 if(op==4) return a>b;
 if(op==5) return a>=b;
 return 99;
}
extunary(x,op) int x,op; {
 if(op==0) return -x;
 if(op==1) return ~x;
 if(op==2) return !x;
 return !!x;
}
exttext() { return ".gchar;.1 $+5 #42"; }
