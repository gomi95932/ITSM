import { computed, ref, watch, type Ref } from 'vue';
import { attachmentMime, isAttachmentImage } from './ticket-attachments';

// Providers supply editable evidence, never a service code, assignment or ticket action.
export interface IntakeRecognizer {
  readonly kind: 'local-ocr' | 'multimodal';
  recognize(input: { description: string; image: File }, signal: AbortSignal): Promise<{
    text: string;
    confidence: number; // 0..1
  }>;
}

type Attachment = { id: string; file: File };
type Reading = Attachment & { state: 'pending' | 'ready' | 'empty' | 'failed' | 'skipped'; text: string };
export const imageLimit = 2;

export function useIntakeRecognition(attachments: Ref<Attachment[]>, description: Ref<string>, category: Ref<string>,
  provider: IntakeRecognizer) {
  const images = computed(() => attachments.value.filter(({file}) => isAttachmentImage(attachmentMime(file))));
  const readings = ref<Reading[]>([]);
  const recognizing = computed(() => readings.value.some(row => row.state === 'pending'));
  const recognizedText = computed(() => readings.value.map(row => row.text.trim()).filter(Boolean).join('\n'));
  const matchText = computed(() => [description.value.trim(), recognizedText.value]
    .filter((part, index, parts) => part && parts.indexOf(part) === index).join('\n'));

  watch(images, list => {
    readings.value = list.slice(0, imageLimit).map(({id, file}) =>
      readings.value.find(row => row.id === id) ?? { id, file, state: 'pending', text: '' });
  }, { immediate: true });

  // A single active job bounds memory on mobile. Removing a file or leaving the
  // matching step cancels its job; previous edits survive a return to this step.
  watch(() => category.value ? undefined : readings.value.find(row => row.state === 'pending'),
    async (row, _, onCleanup) => {
      if (!row) return;
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
        row.state = 'failed';
      }, 30000);
      onCleanup(() => { clearTimeout(timer); controller.abort(); });
      try {
        const result = await provider.recognize({ description: description.value, image: row.file }, controller.signal);
        if (controller.signal.aborted) return;
        if (result.confidence >= 0.45 && /[\p{L}\p{N}]{2}/u.test(result.text)) {
          row.text = result.text.slice(0, 1000);
          row.state = 'ready';
        } else row.state = 'empty';
      } catch {
        if (!controller.signal.aborted) row.state = 'failed';
      } finally { clearTimeout(timer); }
    }, { immediate: true });
  return { readings, recognizing, recognizedText, matchText, imageCount: computed(() => images.value.length) };
}
