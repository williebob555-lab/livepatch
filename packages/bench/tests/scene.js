const B=(id,kind,name,x,y,m={})=>({edit:'addBlock',id,block:{kind,name,at:{x,y},...m}});
const C=(id,a,b,out='out',to='in')=>({edit:'addCable',id,cable:{from:{block:a,port:out},to:{block:b,port:to}}});
const T=(block,param)=>({block,param});
module.exports=[B('h','app-in','Guitar',-160,-160,{config:{channels:1}}),B('u','group','Night Shift',240,60),B('o','app-out','Stream',1300,-160,{config:{channels:2}}),B('x','compressor','Tamer',1020,240),
B('pi','group-in','In',0,60,{within:'u',look:{port:'in'}}),B('pr','group-in','Return',0,420,{within:'u',look:{port:'return'}}),B('ps','group-out','Send',1240,420,{within:'u',look:{port:'send'}}),B('pm','group-out','Main L',1700,60,{within:'u',look:{port:'left'}}),
B('g','noise-gate','Hush',320,0,{within:'u'}),B('c','compressor','Squeeze',760,0,{within:'u'}),B('e','eq','Tone',1200,0,{within:'u'}),B('e2','eq','Wet Tone',420,400,{within:'u'}),
C('1','pi','g'),C('2','g','c'),C('3','c','e'),C('4','e','pm'),C('5','c','ps'),C('6','pr','e2'),C('7','e2','pm'),
C('8','h','u','out','pi'),C('9','u','o','pm','in'),C('10','u','x','ps','in'),C('11','x','u','out','pr'),
{edit:'setLook',id:'u',look:{board:{ties:{'k1':[T('c','threshold')],'k2':[T('c','ratio')],'k3':[T('e','low')],'k4':[T('e','mid')],'k5':[T('e','high')],s1:[T('g','on')],s2:[T('c','on')],s3:[T('e','on')],s4:[T('e2','on')],pedal:[T('e','high')],'k23':[T('c','make-up')]}}}}];
