<script setup lang="ts">
import { computed, ref, watch } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { apiJson } from "../../shared/api";
import { appUser } from "../../shared/mobile/access";
import { pendingBooking, confirmBooking } from "../../shared/pendingBooking";
import type { Food, Entry } from "../nutrition/types";
const props=defineProps<{day:string;foods?:Food[];loading?:boolean;error?:string}>();
const emit=defineEmits<{saved:[]}>();
const favorite=computed(()=> (props.foods??[]).filter(f=>f.favorite&&f.unit).sort((a,b)=>a.name.localeCompare(b.name)));
const selection=ref(""),quantity=ref<number|string>(""),busy=ref(false),message=ref(""),failure=ref("");
const food=computed(()=>favorite.value.find(f=>f.id===selection.value));
const preview=computed(()=>{const f=food.value,amount=quantity.value;if(!f||typeof amount!=="number"||!Number.isFinite(amount)||amount<=0)return [];return (["kcal","protein","carbs","fat"] as const).map(key=>({label:{kcal:"Energy",protein:"Protein",carbs:"Carbs",fat:"Fat"}[key],value:f.macros[key]==null?"—":new Intl.NumberFormat(undefined,{maximumFractionDigits:key==="kcal"?0:1}).format(f.macros[key]!*amount/100)+" "+(key==="kcal"?"kcal":"g")}));});
const valid=computed(()=>!!food.value && typeof quantity.value==="number"&&Number.isFinite(quantity.value)&&quantity.value>0);
watch(favorite, items=>{if(!items.some(f=>f.id===selection.value))selection.value=items[0]?.id??"";},{immediate:true});
watch(selection,()=>{quantity.value=food.value?.suggested??food.value?.typical??"";message.value="";failure.value="";},{immediate:true});
watch([()=>appUser.value?.id,()=>props.day],()=>{message.value="";failure.value="";});
async function save(){
  if(!valid.value||busy.value||!food.value||!appUser.value)return;
  const owner=appUser.value.id,day=props.day,selected=food.value,amount=Number(quantity.value);
  const values={day,foodId:selected.id,quantity:amount};
  busy.value=true;failure.value="";message.value="";
  try{
    const booking=await pendingBooking("nutrition",values,owner);
    if(appUser.value?.id!==owner)return;
    const result=await apiJson<Entry>("/nutrition/entries",{method:"POST",body:JSON.stringify({...values,bookingId:booking.id})});
    if(!result?.id||!result.macros)throw new Error("The save could not be confirmed.");
    await confirmBooking(booking);
    if(appUser.value?.id===owner){if(props.day===day)message.value="Added "+selected.name+".";emit("saved");}
  }catch{if(appUser.value?.id===owner&&props.day===day)failure.value="Could not confirm save. Retry uses the same booking.";}
  finally{busy.value=false;}
}
</script>
<template>
  <article class="home-card home-quick-widget" :aria-busy="busy||loading||undefined">
    <a class="home-card-heading" :href="'/nutrition?date='+day+'&action=quick-add#today'"><h3><AppIcon name="foodCapture"/>Quick add food</h3><AppIcon name="right" :size="18"/></a>
    <form v-if="favorite.length" class="home-quick-form" @submit.prevent="save">
      <div v-if="favorite.length>1" class="home-quick-favorites" aria-label="Favorite food shortcuts"><button v-for="f in favorite.slice(0,3)" :key="f.id" type="button" :aria-pressed="selection===f.id" :disabled="busy" @click="selection=f.id">{{f.name}}</button></div>
      <div class="home-quick-fields">
      <label>Favorite food<select v-model="selection" :disabled="busy"><option v-for="f in favorite" :key="f.id" :value="f.id">{{f.name}}</option></select></label>
      <label>Amount ({{food?.unit??"g"}})<input v-model.number="quantity" type="number" min="0.01" step="any" inputmode="decimal" :disabled="busy" required/></label>
      </div>
      <dl v-if="preview.length" class="home-quick-preview" aria-label="Estimated portion macros"><div v-for="item in preview" :key="item.label"><dt>{{item.label}}</dt><dd>{{item.value}}</dd></div></dl>
      <div class="home-quick-actions"><a class="home-widget-action" :href="'/nutrition?date='+day+'&action=quick-add#today'">All foods</a>
      <button type="submit" :disabled="!valid||busy" class="home-quick-submit dashboard-primary"><AppIcon name="add" :size="16"/>Add food</button></div>
    </form>
    <p v-else class="home-note">{{loading?"Loading favorites…":error?"Could not load favorites.":"Mark foods as favorites in Nutrition."}}</p>
    <p v-if="failure" class="home-note" role="alert">{{failure}}</p>
    <p v-if="message" class="home-note" role="status">{{message}}</p>
    <a v-if="!favorite.length" class="home-widget-action" :href="'/nutrition?date='+day+'&action=quick-add#today'">All foods</a>
  </article>
</template>
