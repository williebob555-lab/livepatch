"""Makes crates/lp-core/data/head.bin, how one right ear hears from 187 directions, from a measured head."""
import sys,struct
import numpy as np
d=open(sys.argv[1],'rb').read()
sr,L,V,I=struct.unpack('<4I',d[4:20])
a=np.frombuffer(d,'<f4',offset=20+4*I).reshape(V,3+2*L).astype(float)
pos=a[:,:3]/np.linalg.norm(a[:,:3],axis=1)[:,None]
N=1024;TAPS=96
M=lambda h:np.abs(np.fft.rfft(h,N,axis=1))
l,r=M(a[:,3:3+L]),M(a[:,3+L:])
mirror=np.array([np.argmax(pos@(p*[-1,1,1])) for p in pos]);assert np.allclose(pos[mirror]*[-1,1,1],pos,atol=1e-3)
m=np.sqrt(np.maximum(r,1e-4)*np.maximum(l[mirror],1e-4))        # both ears alike, so that the middle is in the middle
f=np.fft.rfftfreq(N,1/sr)
# A twelfth of an octave wide, which takes the ripple of the room away.
P=m**2;C=np.concatenate([np.zeros((V,1)),np.cumsum(P,1)],1)
lo=np.floor(np.arange(len(f))*2**(-1/12)).astype(int);hi=np.minimum(np.ceil(np.arange(len(f))*2**(1/12)).astype(int),len(f)-1)
m=np.sqrt((C[:,hi+1]-C[:,lo])/(hi-lo+1))
# What a loudspeaker for measuring can't do is the same from everywhere.
low=np.exp(np.log(m[:,(f>280)&(f<400)]).mean());t=np.clip((f-150)/250,0,1);m=np.exp(np.log(low)*(1-t)+np.log(m)*t)
t=np.clip((f-16500)/3000,0,1);top=m[:,np.argmin(abs(f-16500))][:,None];m=np.exp(np.log(m)*(1-t)+np.log(top)*t)
flat=abs(pos[:,1])<.01;band=(f>200)&(f<10000)
m*=np.sqrt(.5/((m[flat][:,band]**2/f[band]).sum()/(1/f[band]).sum()/flat.sum()))
# The shortest sound with these strengths.
full=np.concatenate([m,m[:,-2:0:-1]],1);c=np.fft.ifft(np.log(full),axis=1).real
w=np.zeros(N);w[0]=w[N//2]=1;w[1:N//2]=2
h=np.fft.ifft(np.exp(np.fft.fft(c*w,axis=1)),axis=1).real[:,:TAPS]
h*=np.where(np.arange(TAPS)<TAPS*.7,1,.5+.5*np.cos(np.pi*(np.arange(TAPS)-TAPS*.7)/(TAPS*.3)))
g=np.fft.rfft(h,N,axis=1);err=20*np.log10(abs(g)/m)[:,(f>60)&(f<15000)];print('error dB',np.sqrt((err**2).mean()),abs(err).max(),'peak',abs(h).max())
S=8192
out=struct.pack('<4sHHI',b'EAR1',V,TAPS,sr)
for p,q in zip(pos,h): out+=np.round(p*32767).astype('<i2').tobytes()+np.round(q*S).clip(-32768,32767).astype('<i2').tobytes()
open(sys.argv[2],'wb').write(out);print(len(out))
for n,v in dict(front=[0,0,-1],right=[1,0,0],left=[-1,0,0],back=[0,0,1],up=[0,1,0]).items():
    k=np.argmax(pos@np.array(v));print(n,[round(float(20*np.log10(np.interp(x,f,m[k]))),1) for x in (100,300,1000,3000,6000,10000,15000)])
