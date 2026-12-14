<script setup lang="ts">
import { ref, watch } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { apiJson } from "../../shared/api";
import { appUser } from "../../shared/mobile/access";
import { pendingBooking, confirmBooking } from "../../shared/pendingBooking";
import { journalHref, timezone } from "../journal/model";
const props=defineProps<{day:string}>();
const emit=defineEmits<{saved:[]}>();
const body=ref(""),busy=ref(false),message=ref(""),error=ref("");
watch([()=>appUser.value?.id,()=>props.day],()=>{body.value="";message.value="";error.value="";});
async function save(){
  if(!body.value.trim()||busy.value||!appUser.value)return;
  const owner=appUser.value.id,day=props.day;
  const payload={body:body.value.trim(),title:"",effectiveDay:day,effectiveAt:null,timezone:timezone(),references:[{kind:"calendar_day",target:day,timezone:timezone()}],values:[]};
  busy.value=true;error.value="";message.value="";
  try{
    const booking=await pendingBooking("journal-quick",payload,owner);
    if(appUser.value?.id!==owner)return;
    await apiJson("/journal/entries",{method:"POST",body:JSON.stringify({...payload,requestId:booking.id})});
    await confirmBooking(booking);
    if(appUser.value?.id===owner){if(props.day===day){body.value="";message.value="Entry saved.";}emit("saved");}
  }catch{if(appUser.value?.id===owner&&props.day===day)error.value="Could not confirm save. Retry uses the same request.";}
  finally{busy.value=false;}
}
</script>
<template>
  <article class="home-card home-quick-widget" :aria-busy="busy||undefined">
    <a class="home-card-heading" :href="journalHref('calendar_day',day,day)"><h3><AppIcon name="edit"/>Quick journal</h3><AppIcon name="right" :size="18"/></a>
    <form class="home-quick-form" @submit.prevent="save">
      <textarea v-model="body" aria-label="Journal entry" placeholder="A thought, a moment, a reflection…" maxlength="12000" rows="3" :disabled="busy" required/>
      <div class="home-quick-actions"><a class="home-widget-action" :href="journalHref('calendar_day',day,day)">Full editor</a><button type="submit" class="home-quick-submit dashboard-primary" :disabled="busy||!body.trim()">Save entry</button></div>
    </form>
    <p v-if="message" class="home-note" role="status">{{message}}</p>
    <p v-if="error" class="home-note" role="alert">{{error}}</p>
  </article>
</template>
