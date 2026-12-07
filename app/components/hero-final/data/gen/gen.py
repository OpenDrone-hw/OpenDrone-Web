import json, math, re
H='/Users/stan/Incutec/OpenDrone/hardware'
OR=json.load(open('orient.json'))
PCB={'OpenFC-Lite':'OpenFC-Lite/hardware/OpenFC.kicad_pcb','OpenFC-Lite-Mini':'OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb',
 'OpenRX-Mono':'OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb','OpenRX-Lite-UFL':'OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb',
 'OpenESC-30x30':'OpenESC-30x30/hardware/4in1.kicad_pcb','OpenESC-20x20':'OpenESC-20x20/hardware/4in1-mini.kicad_pcb'}
GLBNODE={}
D={n:json.load(open(n+'.json')) for n in PCB}
FIX={'QFN-32-1EP_5x5mm':(5,5),'QFN-12_EP_2x2':(2,2),'WSON-6-1EP_2x2mm':(2,2),'PowerDI3333-8':(3.3,3.3),'U.FL':(2.6,3.0),'ESP32':(5,5)}
def nets(f): return {p['num']:p['net'] for p in f['pads'] if p['num']}
def fp(n,ref): return next(f for f in D[n]['footprints'] if f['ref']==ref)
def padext(f):
    xs=[p['x']+s*p['w']/2 for p in f['pads'] if p['w'] for s in(-1,1)]; ys=[p['y']+s*p['h']/2 for p in f['pads'] if p['w'] for s in(-1,1)]
    return (max(xs)-min(xs), max(ys)-min(ys)) if xs else (1,1)
def body(f):
    m=re.search(r'L(\d+\.?\d*)-W(\d+\.?\d*)',f['lib'])
    dims=None
    if m: dims=(float(m.group(1)),float(m.group(2)))
    else:
        for k,v in FIX.items():
            if k in f['lib'] or k in (f['value'] or ''): dims=v
    pw,ph=padext(f)
    if not dims: return round(pw,2),round(ph,2)
    a,b=max(dims),min(dims)
    return (a,b) if pw>=ph else (b,a)
def worldext(w,h,rot):
    r=math.radians(rot); c,s=abs(math.cos(r)),abs(math.sin(r))
    return round(w*c+h*s,2), round(w*s+h*c,2)
def chip(n,ref,role,group,extra=None,part=None):
    f=fp(n,ref); w,h=body(f); W,Hh=worldext(w,h,f['rot'])
    c={'ref':ref,'part':part or (f['value'] or '').replace('_C39843328',''),'role':role,'group':group,'board':n,'xMm':round(f['x'],3),'yMm':round(f['y'],3),
       'side':'top' if f['layer']=='F.Cu' else 'bottom','wMm':W,'hMm':Hh,'rotDeg':f['rot'],'source':PCB[n]}
    if extra: c.update(extra)
    return c
def padchip(n,f,num,role,group,label,extra=None):
    p=next(p for p in f['pads'] if p['num']==num); a=math.radians(-f['rot'])
    X=f['x']+p['x']*math.cos(a)-p['y']*math.sin(a); Y=f['y']+p['x']*math.sin(a)+p['y']*math.cos(a)
    # A pad's angle in the board file is absolute (footprint angle included).
    W,Hh=worldext(p['w'],p['h'],p.get('rot',f['rot']))
    c={'ref':f'{f["ref"]}.{num}','part':label,'role':role,'group':group,'board':n,'xMm':round(X,3),'yMm':round(Y,3),'side':'top' if f['layer']=='F.Cu' else 'bottom','wMm':W,'hMm':Hh,'rotDeg':f['rot'],'source':PCB[n],'net':p['net']}
    if extra: c.update(extra)
    return c
def other(n,net,via='R'):
    # follow a 2-pad passive from net to its other net
    for f in D[n]['footprints']:
        if not f['ref'].startswith(via): continue
        ns=[p['net'] for p in f['pads'] if p['num'] in('1','2')]
        if net in ns and len(ns)==2: return ns[1-ns.index(net)], f['ref']
    return None,None

def fc(n, mcu, ldo18, ldo33, rxConn, rxPads):
    out=[chip(n,mcu,'Flight controller MCU: runs Betaflight, reads the IMU on SPI, decodes CRSF, outputs DShot','mcu'),
         chip(n,'U9','IMU: 3-axis gyro and 3-axis accelerometer on SPI, interrupt line to the MCU','imu'),
         chip(n,ldo18,'1.8 V LDO: separate supply for the IMU (+1.8V_GYRO to BMI270 VDD)','power'),
         chip(n,ldo33,'3.3 V LDO: MCU IO, IMU IO, microSD, OSD','power'),
         chip(n,'X1','12 MHz crystal for the MCU','clock'),
         chip(n,'Card1','microSD slot: blackbox log on SPI','storage'),
         chip(n,'P1','ESC connector, JST SH 8-pin: +BATT, GND, current, telemetry, M1-M4','esc-link')]
    if rxConn: out.append(chip(n,rxConn,'Receiver connector, JST SH 4-pin: +5V, GND, PIO UART0 RX/TX','rx-link'))
    for ref,lab in rxPads:
        f=fp(n,ref); out.append(padchip(n,f,'1','Receiver solder pad ('+lab+')','rx-link',lab))
    for i,ref in enumerate(['J35','J37','J39','J41']):
        f=fp(n,ref); out.append(padchip(n,f,'1',f'Motor {i+1} signal pad (DShot out)','esc-link',f'M{i+1}'))
    return out

def rx(n, radio, osc, extra):
    out=[chip(n,radio[0],radio[1],'radio'), chip(n,'U1','MCU: runs ExpressLRS, drives the radio over SPI, outputs CRSF on UART0','mcu'),
         chip(n,'OSC1',osc,'clock'), chip(n,'X1','40 MHz crystal for the ESP32-C3','clock'),
         chip(n,'J1','U.FL antenna connector (link antenna)','rf'), chip(n,'FL1','2.4 GHz filter','rf'),
         chip(n,'AE1','Ceramic Wi-Fi antenna for the ESP32-C3 (configuration and updates)','rf'),
         chip(n,'U2','3.3 V LDO from the 5 V pad','power')]
    out+=extra
    for ref,lab,role in [('TP1','RX','CRSF serial input to the receiver (from FC TX)'),('TP2','TX','CRSF serial output from the receiver (to FC RX)'),('TP3','5V','5 V supply pad'),('TP4','GND','Ground pad')]:
        out.append(chip(n,ref,role,'fc-link',part=f'Solder pad {lab}'))
    return out

def esc(n, outlineRef):
    d=D[n]; out=[]
    mcus=[f for f in d['footprints'] if f['value']=='AT32F421G8U7']
    drv=[f for f in d['footprints'] if f['value']=='NSG2065Q']
    fets=[f for f in d['footprints'] if f['ref'].startswith('Q')]
    for m in mcus:
        ch=int(re.search(r'/ESC(\d)/',[v for v in nets(m).values() if v and v.startswith('/ESC')][0]).group(1))
        dshot,r=other(n,nets(m)['25'])
        out.append(chip(n,m['ref'],f'Channel {ch} MCU: runs AM32, decodes DShot on {dshot.strip("/")}, times commutation from back-EMF','mcu',{'channel':ch,'dshotNet':dshot,'dshotPin':'PB4 (pad 25) via '+r}))
    for g in drv:
        ch=int(re.search(r'/ESC(\d)/',nets(g)['1']).group(1))
        out.append(chip(n,g['ref'],f'Channel {ch} gate driver: three half-bridges, takes AH/BH/CH and AL/BL/CL from the MCU, drives 6 FET gates','gate-driver',{'channel':ch}))
    for q in fets:
        ns=nets(q); hs= ns['3']=='+BATT'
        ph_net= ns['1'] if hs else ns['3']
        mch=re.match(r'/ESC(\d)/Motor([ABC])',ph_net); ch=int(mch.group(1)); ph=mch.group(2)
        gnet,r=other(n,ns['2'])
        out.append(chip(n,q['ref'],f'Channel {ch} phase {ph} {"high" if hs else "low"}-side MOSFET','fet',
            {'channel':ch,'phase':ph,'highSide':hs,'gateNet':gnet,'gateResistor':r,'drainNet':ns['3'],'sourceNet':ns['1']}))
    # motor solder pads and FC connector
    o=fp(n,outlineRef)
    for p in o['pads']:
        net=p['net'] or ''
        mm=re.match(r'/ESC(\d)/Motor([ABC])',net)
        if mm: out.append(padchip(n,o,p['num'],f'Channel {mm.group(1)} motor wire pad, phase {mm.group(2)}','motor-pad',f'Motor {mm.group(1)} {mm.group(2)}',{'channel':int(mm.group(1)),'phase':mm.group(2)}))
    out.append(chip(n,'J1','FC connector, JST SH 8-pin: +BATT, GND, current, M1-M4 (pin 4 not connected)','fc-link'))
    out.append(chip(n,'U13','Buck regulator: battery to +10 V for the gate drivers','power'))
    out.append(chip(n,'U12','Current-sense amplifier (CURR to the FC)','sense'))
    return out

BOARD={'od5':{'fc':'OpenFC-Lite','rx':'OpenRX-Mono','esc':'OpenESC-30x30'},'od3':{'fc':'OpenFC-Lite-Mini','rx':'OpenRX-Lite-UFL','esc':'OpenESC-20x20'}}
CH={}
CH['OpenFC-Lite']=fc('OpenFC-Lite','U2','U15','U7','CN1',[('J43','PIO UART0 TX'),('J44','PIO UART0 RX')])
CH['OpenFC-Lite-Mini']=fc('OpenFC-Lite-Mini','U10','U12','U7',None,[('J43','PIO UART0 TX'),('J44','PIO UART0 RX')])
CH['OpenRX-Mono']=rx('OpenRX-Mono',('U3','Radio transceiver: receives the ExpressLRS packet on sub-GHz or 2.4 GHz, controlled over SPI by the ESP32-C3'),'32 MHz TCXO for the LR1121',
   [chip('OpenRX-Mono','U4','2.4 GHz PA/LNA','rf'),chip('OpenRX-Mono','U5','RF switch: 2.4 GHz and sub-GHz paths share one U.FL','rf'),chip('OpenRX-Mono','T1','Sub-GHz matching network (IPD)','rf')])
CH['OpenRX-Lite-UFL']=rx('OpenRX-Lite-UFL',('U3','Radio transceiver: receives the ExpressLRS packet on 2.4 GHz, controlled over SPI by the ESP32-C3'),'52 MHz TCXO for the SX1281',[])
CH['OpenESC-30x30']=esc('OpenESC-30x30','U3')
CH['OpenESC-20x20']=esc('OpenESC-20x20','U4')
json.dump({'board':BOARD,'chips':CH},open('chips.gen.json','w'),indent=1)
for k,v in CH.items(): print(k,len(v))
