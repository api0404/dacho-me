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
const preview=computed(()=>food.value&&typeof quantity.value==="number"&&quantity.value>0&&food.value.macros.kcal!=null?Math.round(food.value.macros.kcal*quantity.value/100):null);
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
    <a class="home-card-heading" :href="'/nutrition?date='+day+'&action=quick-add#today'"><h3><AppIcon name="nutrition"/>Quick add food</h3><AppIcon name="right" :size="18"/></a>
    <form v-if="favorite.length" class="home-quick-form" @submit.prevent="save">
      <label>Favorite food<select v-model="selection" :disabled="busy"><option v-for="f in favorite" :key="f.id" :value="f.id">{{f.name}}</option></select></label>
      <label>Amount ({{food?.unit??"g"}})<input v-model.number="quantity" type="number" min="0.01" step="any" inputmode="decimal" :disabled="busy" required/></label>
      <button type="submit" :disabled="!valid||busy" class="home-quick-submit dashboard-primary"><AppIcon name="add" :size="16"/>Add food</button>
    </form>
    <p v-else class="home-note">{{loading?"Loading favorites…":error?"Could not load favorites.":"Mark foods as favorites in Nutrition."}}</p>
    <p v-if="preview!=null&&!message&&!failure" class="widget-footnote">Estimated {{preview.toLocaleString()}} kcal</p>
    <p v-if="failure" class="home-note" role="alert">{{failure}}</p>
    <p v-if="message" class="home-note" role="status">{{message}}</p>
    <a class="home-widget-action" :href="'/nutrition?date='+day+'&action=quick-add#today'">All foods</a>
  </article>
</template>
