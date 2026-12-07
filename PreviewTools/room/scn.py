import struct,sys,collections
def load(path):
    d=open(path,'rb').read()
    n=struct.unpack_from('<I',d,0x48)[0]; p=0x4c; st=[None]
    for i in range(n):
        l=struct.unpack_from('<I',d,p)[0]; p+=4; st.append(d[p:p+l].decode('utf8','replace')); p+=l
    return d,p,st
def parse(path, verbose=0):
    global D
    d,p,st=load(path); end=len(d); base=struct.unpack_from('<I',d,4)[0]; end=base if base<len(d) else len(d); root=[]; stack=[root]; tags=collections.Counter(); n=0
    while p+2<=end:
        t=struct.unpack_from('<H',d,p)[0]; q=p; p+=2; tags[t]+=1; n+=1
        if t==0: # end
            if len(stack)>1: stack.pop()
            if verbose and n<verbose: print(hex(q),'END')
            continue
        if p+8>end: break
        k,l=struct.unpack_from('<II',d,p); p+=8
        if k>=len(st): print('BAD key at',hex(q),'tag',t,k,l); break
        key=st[k]
        if t==15:
            off=struct.unpack_from('<I',d,p)[0]; p+=4; stack[-1].append((key,(15,(base+off,l)))); continue
        if t==14:
            c=[]; stack[-1].append((key,c)); stack.append(c); val='{'
            assert l==0 or True
        else:
            raw=d[p:p+l]; p+=l
            if t==24: val=st[struct.unpack('<I',raw)[0]]
            elif t==2: val=struct.unpack('<i',raw)[0] if l==4 else raw
            elif t==6: val=struct.unpack('<I',raw)[0] if l==4 else raw
            elif t==1: val=bool(raw[0]) if raw else None
            elif l in(8,12,16,64) and t not in(23,): val=raw
            else: val=raw
            stack[-1].append((key,(t,val)))
        if verbose and n<verbose: print(hex(q),t,key,l,(val if l<70 else '...'))
    return root,tags
if __name__=='__main__':
    r,t=parse(sys.argv[1],int(sys.argv[2])); print(t)
