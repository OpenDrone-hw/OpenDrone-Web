import sys, json, math, sexpdata
from sexpdata import Symbol
def S(x): return x.value() if isinstance(x, Symbol) else x
def find(l, name): return [e for e in l if isinstance(e, list) and e and S(e[0])==name]
def one(l, name):
    r=find(l,name); return r[0] if r else None
def parse(path):
    data=sexpdata.loads(open(path).read())
    out={'footprints':[], 'edge':None}
    xs=[];ys=[]
    for g in data:
        if isinstance(g,list) and g and S(g[0]) in ('gr_line','gr_rect','gr_arc','gr_circle','gr_poly'):
            ly=one(g,'layer')
            if ly and S(ly[1])=='Edge.Cuts':
                for k in ('start','end','mid','center'):
                    p=one(g,k)
                    if p: xs.append(p[1]); ys.append(p[2])
                pts=one(g,'pts')
                if pts:
                    for p in find(pts,'xy'): xs.append(p[1]); ys.append(p[2])
    if xs: out['edge']=[min(xs),min(ys),max(xs),max(ys)]
    for fp in find(data,'footprint'):
        name=S(fp[1]); layer=S(one(fp,'layer')[1]); at=one(fp,'at')
        x,y=at[1],at[2]; rot=at[3] if len(at)>3 else 0
        props={}
        for p in find(fp,'property'): props[S(p[1])]=S(p[2])
        for t in find(fp,'fp_text'):
            if S(t[1])=='reference': props.setdefault('Reference',S(t[2]))
            if S(t[1])=='value': props.setdefault('Value',S(t[2]))
        pads=[]
        for pd in find(fp,'pad'):
            net=one(pd,'net'); pa=one(pd,'at')
            sz=one(pd,'size')
            pads.append({'num':S(pd[1]),'net':S(net[2]) if net and len(net)>2 else (S(net[1]) if net else None),'x':pa[1],'y':pa[2],'rot':pa[3] if len(pa)>3 else rot,'w':sz[1] if sz else 0,'h':sz[2] if sz and len(sz)>2 else 0})
        ec=[]
        for g in fp:
            if isinstance(g,list) and g and S(g[0]) in ('fp_line','fp_arc','fp_rect','fp_circle','fp_poly'):
                ly=one(g,'layer')
                if ly and S(ly[1])=='Edge.Cuts':
                    for k in ('start','end','mid','center'):
                        p=one(g,k)
                        if p: ec.append((p[1],p[2]))
                    pts=one(g,'pts')
                    if pts:
                        for p in find(pts,'xy'): ec.append((p[1],p[2]))
        if ec:
            a=math.radians(-rot); W=[]
            for (u,v) in ec:
                W.append((x+u*math.cos(a)-v*math.sin(a), y+u*math.sin(a)+v*math.cos(a)))
            out.setdefault('fpEdge',[]).append([min(p[0] for p in W),min(p[1] for p in W),max(p[0] for p in W),max(p[1] for p in W)])
        # courtyard/fab bbox in local coords
        cx=[];cy=[]
        for g in fp:
            if isinstance(g,list) and g and S(g[0]) in ('fp_line','fp_rect','fp_poly'):
                ly=one(g,'layer')
                if ly and S(ly[1]) in ('F.CrtYd','B.CrtYd'):
                    for k in ('start','end'):
                        p=one(g,k)
                        if p: cx.append(p[1]); cy.append(p[2])
                    pts=one(g,'pts')
                    if pts:
                        for p in find(pts,'xy'): cx.append(p[1]); cy.append(p[2])
        out['footprints'].append({'ref':props.get('Reference'),'value':props.get('Value'),'lib':name,'layer':layer,'x':x,'y':y,'rot':rot,
          'crt':[min(cx),min(cy),max(cx),max(cy)] if cx else None,'pads':pads,'props':{k:v for k,v in props.items() if k not in('Reference','Value','Footprint','Datasheet','Description')}})
    return out
if __name__=='__main__':
    print(json.dumps(parse(sys.argv[1])))
