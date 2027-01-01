import test from 'node:test';
import assert from 'node:assert/strict';
import {AsrProtocol} from '../cloud-asr.js';

const taskId = '3756efcf-8388-41c8-832a-9a70bf046f55';
const packet = (event, payload={}) => ({header:{event, task_id:taskId}, payload});
const result = (sentence_id, text, sentence_end=false, extra={}) => packet('result-generated', {
  output:{sentence:{sentence_id, text, sentence_end, ...extra}},
});
const state = (event, stable='', live='') => ({event, stable, live});
function started() {
  const asr = new AsrProtocol({taskId});
  asr.start();
  assert.deepEqual(asr.receive(packet('task-started')), state('started'));
  return asr;
}

test('run-task and finish-task use the same UUID, duplex mode, and no context', () => {
  const asr = new AsrProtocol({taskId, model:'not-forwarded', context:'not-forwarded'});
  assert.deepEqual(asr.start(), {
    header:{action:'run-task', task_id:taskId, streaming:'duplex'},
    payload:{task_group:'audio', task:'asr', function:'recognition', model:'qwen-audio-4-asr-streaming',
      input:{}, parameters:{format:'pcm', sample_rate:16000, vad_model:'near_meeting_16k', max_sentence_silence:800,
        intermediate_result_enabled:true, heartbeat:true, disfluency_removal_enabled:false}},
  });
  assert.deepEqual(asr.finish(), {
    header:{action:'finish-task', task_id:taskId, streaming:'duplex'}, payload:{input:{}},
  });
});

test('language hints and polish levels are explicitly mapped; auto and off omit optional fields', () => {
  const compact = taskId.replaceAll('-', '');
  for (const [language, hints] of Object.entries({auto:undefined, zh:['zh'], 'zh-en':['zh','en'], en:['en'], ja:['ja'], ko:['ko']})) {
    for (const [polish, level] of Object.entries({off:undefined, light:1, smart:3})) {
      const {header, payload:{parameters}} = new AsrProtocol({taskId:compact, language, polish}).start();
      assert.equal(header.task_id, compact);
      assert.equal('language_hints' in parameters, language !== 'auto');
      assert.deepEqual(parameters.language_hints, hints);
      assert.equal(parameters.disfluency_removal_enabled, polish !== 'off');
      assert.equal('smooth_level' in parameters, polish !== 'off');
      assert.equal(parameters.smooth_level, level);
      assert.equal('smooth_prompt' in parameters, false);
    }
  }
});

test('preview replaces previous text; heartbeat, word stability and compatibility copies cannot commit it', () => {
  const asr = started();
  assert.deepEqual(asr.receive(packet('task-started')), state('ignore'));
  assert.deepEqual(asr.receive(result(1,'',false,{sentence_begin:true})), state('ignore'));
  assert.deepEqual(asr.receive(result(1,'千',false,{words:[{text:'千',fixed:true}]})), state('result','','千'));
  assert.deepEqual(asr.receive(result(0,'',false,{heartbeat:true})), state('ignore','','千'));
  const interim = result(1,'千文');
  interim.payload.output.text = '不同的文本';
  interim.payload.output.output = result(1,'重复内容',true).payload.output;
  assert.deepEqual(asr.receive(interim), state('result','','千文'));
  asr.finish();
  const final = result(1,'千问。',true,{stash:{sentence_id:2,text:'暂存内容'}});
  assert.deepEqual(asr.receive(final), state('result','千问。'));
  assert.deepEqual(asr.receive(packet('task-finished',{output:{},usage:{duration:2}})), state('finished','千问。'));
});

test('deduplicate by sentence ID, not text, and keep later previews during delayed finalization', () => {
  const asr = started();
  asr.receive(result(1,'在'));
  asr.receive(result(2,'再'));
  assert.deepEqual(asr.receive(result(1,'再来。',true)), state('result','再来。','再'));
  assert.deepEqual(asr.receive(result(1,'再来。',true)), state('ignore','再来。','再'));
  assert.deepEqual(asr.receive(result(1,'迟到的预览')), state('ignore','再来。','再'));
  assert.deepEqual(asr.receive(result(2,'再来。',true)), state('result','再来。再来。'));
  asr.finish();
  assert.deepEqual(asr.receive(packet('task-finished')), state('finished','再来。再来。'));
  assert.deepEqual(asr.receive(packet('task-finished')), state('ignore','再来。再来。'));
  assert.deepEqual(asr.receive(result(3,'迟到的句子',true)), state('ignore','再来。再来。'));
});

test('settle in sentence order and keep a genuine unfinished tail only once', () => {
  const asr = started();
  asr.receive(result(2,'again.',true));
  assert.deepEqual(asr.receive(result(1,'Try',true)), state('result','Try again.'));
  asr.finish();
  asr.receive(result(3,'After'));
  assert.deepEqual(asr.receive(result(3,'Afterwards')), state('result','Try again.',' Afterwards'));
  assert.deepEqual(asr.receive(packet('task-finished')), state('finished','Try again. Afterwards'));
});

test('silence and an explicitly empty final never restore a discarded hypothesis', () => {
  const silent = started();
  silent.finish();
  assert.deepEqual(silent.receive(packet('task-finished')), state('finished'));
  const asr = started();
  asr.receive(result(1,'嗯'));
  asr.receive(result(1,'',true));
  asr.finish();
  assert.deepEqual(asr.receive(packet('task-finished')), state('finished'));
});

function safeError(run, message) {
  assert.throws(run, error => {
    assert.ok(error instanceof Error);
    assert.equal(error.cloudSafe, true);
    assert.equal(error.message, message);
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(JSON.stringify(error), /private-fixture/);
    return true;
  });
}

test('reject invalid client parameters with a fixed, safe message', () => {
  for (const options of [null, {}, {taskId:42}, {taskId:'private-fixture'}, {taskId,language:'private-fixture'},
    {taskId,language:['zh']}, {taskId,polish:'private-fixture'}, {taskId,polish:null}]) {
    safeError(() => new AsrProtocol(options), '千问语音识别参数无效。');
  }
});

test('wrong tasks, unexpected events and malformed results do not leak untrusted strings', () => {
  const invalid = '千问返回的语音识别数据格式不正确。';
  const asr = started();
  safeError(() => asr.receive({header:{event:'task-finished', task_id:'private-fixture'}}), '千问返回的识别任务编号不匹配。');
  safeError(() => new AsrProtocol({taskId}).receive(result(1,'private-fixture')), invalid);
  for (const message of [null, 'private-fixture', {}, {header:{event:'task-finished'}}, packet('private-fixture'),
    packet('result-generated'), result(0,''), result(-1,''), result(1.2,''), result('1',''), result(1,{}), result(1,'','true')]) {
    safeError(() => asr.receive(message), invalid);
  }
});

test('task-failed is safe before and after task-started and terminates the task', () => {
  for (const asr of [new AsrProtocol({taskId}), started()]) {
    const failure = packet('task-failed', {message:'private-fixture'});
    Object.assign(failure.header, {error_code:'private-fixture', error_message:'private-fixture'});
    safeError(() => asr.receive(failure), '千问语音识别失败，请检查模型权限和可用额度后重试。');
    assert.deepEqual(asr.receive(packet('task-finished')), state('ignore'));
  }
});
