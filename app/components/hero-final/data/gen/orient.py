import json, math
import numpy as np
PAIRS=[('OpenFC-Lite','board-OpenFC-Lite'),('OpenRX-Mono','board-OpenRX-Mono'),('OpenESC-30x30','board-OpenESC-30x30-4in1'),
       ('OpenFC-Lite-Mini','board-OpenFC-Lite-Mini'),('OpenRX-Lite-UFL','board-OpenRX-Lite-UFL'),('OpenESC-20x20','board-OpenESC-20x20-4in1-mini')]
res={}
for kname,gname in PAIRS:
    k=json.load(open(kname+'.json')); g=json.load(open(gname+'.verts.json'))
    edge=k['edge'] or k['fpEdge'][0]; cx=(edge[0]+edge[2])/2; cy=(edge[1]+edge[3])/2
    fr4=np.array([p for pr in g['prims'] if pr['mat'].startswith('fr4') for p in pr['pts']])*1000
    pads=np.array([p for pr in g['prims'] if pr['mat'].startswith('pad') for p in pr['pts']])*1000
    gx=(fr4[:,0].min()+fr4[:,0].max())/2; gy=(fr4[:,1].min()+fr4[:,1].max())/2; zmid=(fr4[:,2].min()+fr4[:,2].max())/2
    top=pads[pads[:,2]>zmid][:,:2]; bot=pads[pads[:,2]<zmid][:,:2]
    def grid(P):
        d={}
        for x,y in P: d.setdefault((int(x*4),int(y*4)),1)
        return d
    G={1:grid(top),-1:grid(bot)}
    kp=[]
    for f in k['footprints']:
        a=math.radians(-f['rot'])
        for p in f['pads']:
            if p['num'] in('',None) or p['w']==0: continue
            # smd pad centre in world
            X=f['x']+p['x']*math.cos(a)-p['y']*math.sin(a); Y=f['y']+p['x']*math.sin(a)+p['y']*math.cos(a)
            # pads stored with 'at' already relative to footprint (rotation included in at angle in kicad files: pad at is fp-local unrotated)
            kp.append((X,Y,1 if f['layer']=='F.Cu' else -1))
    kp=np.array(kp)
    out=[]
    for perm in((0,1),(1,0)):
        for sx in(1,-1):
            for sy in(1,-1):
                M=np.zeros((2,2));M[0,perm[0]]=sx;M[1,perm[1]]=sy
                for fz in(1,-1):
                    P=(kp[:,:2]-[cx,cy])@M.T+[gx,gy]
                    hit=0
                    for (x,y),s in zip(P,kp[:,2]):
                        gg=G[fz*s]; i,j=int(x*4),int(y*4)
                        if any((i+di,j+dj) in gg for di in(-1,0,1) for dj in(-1,0,1)): hit+=1
                    out.append((hit/len(P),M.tolist(),fz))
    out.sort(key=lambda o:-o[0])
    print(kname,[ (round(o[0],3),o[1],o[2]) for o in out[:3]])
    res[kname]={'glb':gname,'kicadCentre':[cx,cy],'glbCentreMm':[gx,gy],'zTopMm':float(fr4[:,2].max()),'zBotMm':float(fr4[:,2].min()),'M':out[0][1],'fz':out[0][2],'score':out[0][0],'second':out[1][0]}
json.dump(res,open('orient.json','w'),indent=1)
