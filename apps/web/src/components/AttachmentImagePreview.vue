<script setup lang="ts">
import { onBeforeUnmount,ref,watch } from 'vue';
import { Image,LoaderCircle,X } from 'lucide-vue-next';
import { ApiError,errorText } from '../api';
import { readTicketAttachment } from '../ticket-attachments';

const props=defineProps<{ticketId:string;id:string;name:string;mime:string;size:number;automatic:boolean}>();
const dialog=ref<HTMLDialogElement>(),url=ref(''),error=ref(''),loading=ref(false),broken=ref(false);
let request:AbortController|undefined;

function releaseImage(){
  if(url.value)URL.revokeObjectURL(url.value);
  url.value='';
}
function cancelLoad(){
  request?.abort();request=undefined;loading.value=false;
}
async function loadImage(){
  if(request||url.value)return;
  const controller=new AbortController();request=controller;loading.value=true;error.value='';broken.value=false;
  try{
    const blob=await readTicketAttachment(props.ticketId,props.id,controller.signal);
    if(controller.signal.aborted)return;
    if(blob.type!==props.mime||blob.size!==props.size)throw new ApiError(400,'ATTACHMENT_CONTENT_MISMATCH');
    url.value=URL.createObjectURL(blob);
  }catch(e){if(!controller.signal.aborted)error.value=errorText(e);}
  finally{if(request===controller){request=undefined;loading.value=false;}}
}
function openPreview(){
  if(!dialog.value||dialog.value.open)return;
  dialog.value.showModal();
  void loadImage();
}
function closePreview(){
  if(!props.automatic){cancelLoad();releaseImage();}
}
function decodingFailed(){
  broken.value=true;releaseImage();
}
watch(()=>props.automatic,automatic=>{
  if(automatic)void loadImage();
  else if(!dialog.value?.open){cancelLoad();releaseImage();}
},{immediate:true});
onBeforeUnmount(()=>{cancelLoad();releaseImage();});
</script>

<template>
  <button type="button" class="icon-button thumbnail" :class="{'has-image':url}" :aria-label="`预览 ${name}`" :title="`预览 ${name}`" @click="openPreview">
    <img v-if="url" :src="url" alt="" decoding="async" @error="decodingFailed"/>
    <LoaderCircle v-else-if="loading" class="spin" :size="18" aria-hidden="true"/>
    <Image v-else :size="18" aria-hidden="true"/>
  </button>
  <dialog ref="dialog" class="image-dialog" :aria-label="`附件预览：${name}`" @close="closePreview">
    <div class="preview-heading"><h3>{{name}}</h3><button class="icon-button" type="button" title="关闭预览" aria-label="关闭预览" autofocus @click="dialog?.close()"><X :size="20" aria-hidden="true"/></button></div>
    <div class="preview-content">
      <img v-if="url" :src="url" :alt="name" @error="decodingFailed"/>
      <p v-else-if="loading" role="status">正在加载图片</p>
      <p v-else-if="broken||error" role="alert">{{broken?'此图片无法预览，可尝试下载原文件。':error}}</p>
    </div>
  </dialog>
</template>

<style scoped>
.icon-button.thumbnail{flex:none;width:84px;height:56px;overflow:hidden;padding:0}
.thumbnail.has-image{background:#edf1f3}
.thumbnail img{display:block;width:100%;height:100%;object-fit:contain}
.image-dialog{width:min(900px,calc(100% - 24px));max-height:calc(100% - 24px);padding:0;border:1px solid #ccd6dc;border-radius:8px;background:#fff;color:#222b31}
.image-dialog::backdrop{background:rgb(18 27 34 / 72%)}
.preview-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border-bottom:1px solid #e5e8eb}
.preview-heading h3{margin:0;min-width:0;overflow-wrap:anywhere;font-size:14px}
.preview-content{display:grid;place-items:center;min-height:100px;padding:12px;background:#f4f6f7;text-align:center}
.preview-content img{display:block;max-width:100%;max-height:70vh;object-fit:contain}
@media(max-width:520px){.icon-button.thumbnail{width:64px;height:48px}}
</style>
