// Qwen-Audio-ASR-Streaming: one task per instance. Audio is sent separately as
// mono PCM16 binary frames, after task-started and before finish-task.
const uuid = /^(?:[\da-f]{32}|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i;
const fault = message => Object.assign(new Error(message), {cloudSafe:true});
const invalidReply = () => fault('千问返回的语音识别数据格式不正确。');

export class AsrProtocol {
  #taskId;
  #language;
  #polish;
  #started = false;
  #ended = false;
  #lastFinal = 0;
  #pending = new Map();
  #stable = '';
  #live = '';

  constructor(options) {
    const {taskId, language='auto', polish='off'} = options ?? {};
    if (typeof taskId !== 'string' || !uuid.test(taskId) ||
        !['auto','zh','zh-en','en','ja','ko'].includes(language) || !['off','light','smart'].includes(polish)) {
      throw fault('千问语音识别参数无效。');
    }
    this.#taskId = taskId;
    this.#language = language;
    this.#polish = polish;
  }

  start() {
    const parameters = {
      format:'pcm', sample_rate:16000, vad_model:'near_meeting_16k', max_sentence_silence:800,
      intermediate_result_enabled:true, heartbeat:true, disfluency_removal_enabled:this.#polish !== 'off',
    };
    if (this.#language !== 'auto') parameters.language_hints = this.#language.split('-');
    if (this.#polish !== 'off') parameters.smooth_level = this.#polish === 'light' ? 1 : 3;
    return {
      header:{action:'run-task', task_id:this.#taskId, streaming:'duplex'},
      payload:{task_group:'audio', task:'asr', function:'recognition', model:'qwen-audio-4-asr-streaming', parameters, input:{}},
    };
  }

  finish() {
    // This is a request, not completion: final results can still follow it.
    return {header:{action:'finish-task', task_id:this.#taskId, streaming:'duplex'}, payload:{input:{}}};
  }

  #snapshot(event) {
    return {event, stable:this.#stable, live:this.#live};
  }

  #merge(flush) {
    // Only the consecutive final prefix is stable. If finalization trails the
    // next preview, a late final must not overwrite that newer sentence.
    this.#live = '';
    for (const [id, item] of [...this.#pending].sort(([a],[b]) => a-b)) {
      const previous = this.#live || this.#stable;
      const space = /[a-z0-9가-힣.!?]$/i.test(previous) && /^[a-z0-9가-힣]/i.test(item.text);
      const part = space ? ' ' + item.text : item.text;
      if (flush || (item.final && id === this.#lastFinal + 1)) {
        this.#stable += part;
        this.#lastFinal = id;
        this.#pending.delete(id);
      } else {
        this.#live += part;
      }
    }
  }

  receive(message) {
    const header = message?.header;
    if (typeof header?.event !== 'string' || typeof header.task_id !== 'string') throw invalidReply();
    if (header.task_id !== this.#taskId) throw fault('千问返回的识别任务编号不匹配。');
    if (this.#ended) return this.#snapshot('ignore');
    if (header.event === 'task-failed' || header.error_code || message.error) {
      this.#ended = true;
      throw fault('千问语音识别失败，请检查模型权限和可用额度后重试。');
    }
    if (header.event === 'task-started') {
      if (this.#started) return this.#snapshot('ignore');
      this.#started = true;
      return this.#snapshot('started');
    }
    if (!this.#started) throw invalidReply();
    if (header.event === 'task-finished') {
      this.#ended = true;
      // Retain the last real hypothesis if the service omitted its final.
      this.#merge(true);
      return this.#snapshot('finished');
    }
    if (header.event !== 'result-generated') throw invalidReply();

    // Only sentence.text is authoritative. output.text and output.output are
    // alternate representations; sentence.stash is speculative, never final.
    const sentence = message.payload?.output?.sentence;
    if (sentence?.heartbeat === true) return this.#snapshot('ignore');
    const {sentence_id:id, sentence_end:final, text} = sentence ?? {};
    if (!Number.isSafeInteger(id) || id < 1 || typeof text !== 'string' || typeof final !== 'boolean') {
      throw invalidReply();
    }
    if (id <= this.#lastFinal || this.#pending.get(id)?.final || (sentence.sentence_begin && !text && !final)) {
      return this.#snapshot('ignore');
    }
    this.#pending.set(id, {text:text.trim(), final});
    this.#merge(false);
    return this.#snapshot('result');
  }
}
