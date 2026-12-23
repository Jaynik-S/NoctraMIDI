let ctx,wave,bus,voices=new Set()
export function unlock(){
 if(!ctx){
 ctx=new AudioContext()
 const compressor=ctx.createDynamicsCompressor()
 compressor.connect(ctx.destination)
 bus=compressor
 wave=ctx.createPeriodicWave(new Float32Array(10),Float32Array.from([0,1,.47,.24,.13,.1,.06,.04,.02,.01]))
 }
 if(ctx.state==="suspended")ctx.resume()
 return ctx.currentTime
}
export function silence(){
 for(const {osc,gain} of voices){
 gain.gain.cancelScheduledValues(ctx.currentTime)
 gain.gain.setTargetAtTime(0,ctx.currentTime,.008)
 osc.stop(ctx.currentTime+.04)
 }
 voices.clear()
}
export function tone(pitch,velocity=85,length=.28,at=unlock()){
 const osc=ctx.createOscillator(),gain=ctx.createGain(),voice={osc,gain}
 voices.add(voice)
 osc.onended=()=>voices.delete(voice)
 osc.frequency.value=440*2**((pitch-69)/12)
 osc.setPeriodicWave(wave)
 osc.connect(gain).connect(bus)
 const peak=.19*(velocity/127)**1.45,end=at+Math.min(12,Math.max(.025,length))
 gain.gain.setValueAtTime(0,at)
 gain.gain.linearRampToValueAtTime(peak,at+.005)
 gain.gain.exponentialRampToValueAtTime(peak*Math.exp(-(end-at)*(.55+pitch/115)),end)
 gain.gain.exponentialRampToValueAtTime(.00001,end+.16)
 osc.start(at);osc.stop(end+.17)
}
