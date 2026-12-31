"""Offline integration test. Uses only prepared test WAVs, never a microphone."""
import sys, time, wave, base64, subprocess, json, os
from pathlib import Path

root=Path(__file__).resolve().parents[1]
fixtures=Path(os.environ['VOICEBRIDGE_FIXTURES'])
model=Path(os.environ['VOICEBRIDGE_MODEL'])
original=Path(os.environ['VOICEBRIDGE_REFERENCE_DLL'])
def sample(i):
    with wave.open(str(fixtures/f'tech{i}.wav'),'rb') as w:
        assert (w.getframerate(),w.getsampwidth(),w.getnchannels())==(16000,2,1)
        return w.readframes(w.getnframes())
audio=sample(0)+sample(1)
for mode in ('fast','game'):
    expected=[]
    for lib in (original,root/'native/transcribe.dll'):
        t=time.monotonic()
        p=subprocess.Popen([sys.executable,'-I','-B','-u',str(root/'worker.py'),'--mode',mode,'--model',str(model),'--lib',str(lib)],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
        def call(data,kind):
            req={'id':1,'pcm':base64.b64encode(data).decode(),'op':kind}
            p.stdin.write(json.dumps(req).encode()+b'\n');p.stdin.flush()
            line=p.stdout.readline()
            assert line, ('early exit',p.poll())
            r=json.loads(line)
            print(kind,round(len(data)/32000,3),r,flush=True)
            assert 'error' not in r
            return r
        try:
            info=json.loads(p.stdout.readline()); print(round(time.monotonic()-t,2),info,flush=True)
            assert info.get('ready') and info['mode']==mode and info['native']==(lib!=original)
            if lib==original:
                for data in [audio[:384000],sample(2)]:expected.append(call(data,'offline')['text'])
            else:
                pos=0
                for sec in [1,2,4,8,12]:
                    end=sec*32000
                    r=call(audio[pos:end],'preview');pos=end
                    assert r['cached'][0]==sec*16000
                assert r['cached']==[192000,5,7,12,1,5]
                result=call(b'','final')
                assert result['text']==expected[0],(result,expected[0])
                data=sample(2)
                r=call(data[:23040],'preview');assert r['cached'][0]==11520
                r=call(data[23040:92160],'preview');assert r['cached'][0]==46080
                assert call(data[92160:],'final')['text']==expected[1]
                assert call(data,'final')['text']==expected[1]
        finally:
            p.stdin.close()
            try: p.wait(timeout=12)
            except subprocess.TimeoutExpired: p.kill();p.wait();raise
            assert not p.returncode,p.returncode
    print(mode, 'PASS', flush=True)
