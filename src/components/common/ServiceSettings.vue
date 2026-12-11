<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Plus, Trash2 } from 'lucide-vue-next'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import QdSelect from '@/components/ui/QdSelect.vue'
import QdSwitch from '@/components/ui/QdSwitch.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { nativeBridge } from '@/services/bridge'
import { newProfile, providerOptions, sceneOptions, toAiConfig } from '@/services/serviceProfiles'
import { testAiConnection } from '@/services/aiClient'
import { translateText } from '@/services/translator'
import type { ServiceProfile, ServiceProvider, ServiceScene } from '@/types/models'

const store = useDataStore()
const app = useAppStore()
const selectedId = ref('')
const addProvider = ref<ServiceProvider>('qwen_mt')
const profile = computed(() => store.settings.serviceProfiles.find(p => p.id === selectedId.value))
const keyInput = ref('')
const keySaved = ref(false)
const busy = ref(false)
const result = ref<{ ok: boolean; message: string } | null>(null)
const deleteOpen = ref(false)
const profileOptions = computed(() => store.settings.serviceProfiles.map(p => ({ value: p.id, label: p.name + (p.enabled ? '' : '（停用）') })))
watch(() => store.settings.serviceProfiles, (list) => {
  if (!list.some(p => p.id === selectedId.value)) selectedId.value = list[0]?.id || ''
}, { immediate: true })
watch(selectedId, async id => {
  keyInput.value = ''
  keySaved.value = false
  result.value = null
  if (!id) return
  try {
    const saved = await nativeBridge.hasServiceKey(id)
    if (selectedId.value === id) keySaved.value = saved
  } catch { /* status unavailable */ }
}, { immediate: true })
function add() {
  const p = newProfile(addProvider.value)
  store.updateSettings({ serviceProfiles: [...store.settings.serviceProfiles, p] })
  selectedId.value = p.id
}
function patch(values: Partial<ServiceProfile>) {
  const id = selectedId.value
  store.updateSettings({ serviceProfiles: store.settings.serviceProfiles.map(p => p.id === id ? { ...p, ...values } : p) })
  result.value = null
}
function assign(scene: ServiceScene, id: string) {
  store.updateSettings({ serviceScenes: { ...store.settings.serviceScenes, [scene]: id === 'none' ? '' : id } })
}
function optionsFor(scene: ServiceScene) {
  const selected = store.settings.serviceScenes[scene]
  const choices = store.settings.serviceProfiles.filter(p => (p.enabled || p.id === selected) && (scene === 'translation' || p.provider === 'ai'))
  return [{ value: 'none', label: scene === 'chat' || scene === 'translation' ? '未指定' : '跟随默认 AI' },
    ...choices.map(p => ({ value: p.id, label: p.name + (p.enabled ? '' : '（停用）') }))]
}
async function saveKey(clear = false) {
  const id = selectedId.value
  if (!id || busy.value || (!clear && !keyInput.value.trim())) return
  busy.value = true
  try {
    await nativeBridge.saveServiceKey(id, clear ? '' : keyInput.value)
    if (id === selectedId.value) { keySaved.value = !clear; keyInput.value = '' }
    app.showToast(clear ? '已清除密钥' : '已保存密钥', { variant: 'success' })
  } catch (e) { app.showToast(String(e), { variant: 'destructive' }) }
  finally { busy.value = false }
}
async function remove() {
  const id = selectedId.value
  if (!id || busy.value) return
  busy.value = true
  try {
    await nativeBridge.saveServiceKey(id, '')
    const scenes = { ...store.settings.serviceScenes }
    for (const scene of sceneOptions) if (scenes[scene.value] === id) scenes[scene.value] = ''
    store.updateSettings({ serviceProfiles: store.settings.serviceProfiles.filter(p => p.id !== id), serviceScenes: scenes })
    deleteOpen.value = false
  } catch (e) { app.showToast(String(e), { variant: 'destructive' }) }
  finally { busy.value = false }
}
async function test() {
  const p = profile.value
  if (!p || busy.value) return
  busy.value = true
  result.value = null
  try {
    if (keyInput.value.trim()) { await nativeBridge.saveServiceKey(p.id, keyInput.value); keyInput.value = ''; keySaved.value = true }
    const testResult = p.provider === 'ai'
      ? await testAiConnection(toAiConfig(p))
      : await translateText('Good morning, how are you today?', { profile: { ...p, enabled: true }, targetLang: 'zh', bypassCache: true })
    if (selectedId.value === p.id) result.value = { ok: testResult.ok, message: 'message' in testResult ? testResult.message : testResult.ok ? testResult.translatedText : testResult.error || '翻译失败' }
  } catch (e) { if (selectedId.value === p.id) result.value = { ok: false, message: String(e) } }
  finally { busy.value = false }
}
</script>

<template>
  <div class="space-y-4">
    <section class="space-y-2">
      <div class="font-medium">服务配置</div>
      <div class="flex gap-2 items-center">
        <QdSelect :model-value="addProvider" :options="providerOptions" class="flex-1 min-w-0" @update:model-value="addProvider = $event as ServiceProvider" />
        <QdButton variant="primary" size="sm" @click="add"><Plus class="w-4 h-4" /> 添加</QdButton>
      </div>
      <QdSelect v-if="profileOptions.length" v-model="selectedId" :options="profileOptions" class="w-full" />
      <div v-if="profile" class="border border-border rounded-[var(--radius)] p-3 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <span class="font-medium">{{ providerOptions.find(p => p.value === profile?.provider)?.label }}</span>
          <QdSwitch :model-value="profile.enabled" aria-label="启用服务" @update:model-value="patch({ enabled: $event })" />
        </div>
        <label class="block space-y-1"><span>配置名称</span><QdInput :model-value="profile.name" @update:model-value="patch({ name: $event })" /></label>
        <label v-if="['ai','qwen_mt','libretranslate','custom'].includes(profile.provider)" class="block space-y-1"><span>接口地址</span><QdInput :model-value="profile.baseUrl" @update:model-value="patch({ baseUrl: $event })" /></label>
        <label v-if="['ai','qwen_mt'].includes(profile.provider)" class="block space-y-1"><span>模型名称</span><QdInput :model-value="profile.model" @update:model-value="patch({ model: $event })" /></label>
        <label v-if="profile.provider === 'azure'" class="block space-y-1"><span>Azure 区域</span><QdInput :model-value="profile.region" placeholder="eastus" @update:model-value="patch({ region: $event })" /></label>
        <label v-if="['aliyun','baidu'].includes(profile.provider)" class="block space-y-1"><span>{{ profile.provider === 'aliyun' ? 'AccessKey ID' : 'APP ID' }}</span><QdInput :model-value="profile.accessId" @update:model-value="patch({ accessId: $event })" /></label>
        <div class="space-y-1">
          <span>{{ ['aliyun','baidu'].includes(profile.provider) ? 'Secret' : 'API Key' }}（{{ keySaved ? '已保存' : '未配置' }}）</span>
          <div class="flex gap-2">
            <QdInput v-model="keyInput" type="password" class="flex-1 min-w-0" placeholder="输入新密钥，本地服务可留空" />
            <QdButton size="sm" :disabled="busy || !keyInput.trim()" @click="saveKey()">保存</QdButton>
            <QdButton v-if="keySaved" size="sm" variant="ghost" :disabled="busy" @click="saveKey(true)">清除</QdButton>
          </div>
        </div>
        <label class="block space-y-1"><span>网络代理</span><QdInput :model-value="profile.proxyUrl" placeholder="留空：系统代理；direct：直连" @update:model-value="patch({ proxyUrl: $event })" /></label>
        <label class="block space-y-1"><span>超时（毫秒）</span><QdInput type="number" :model-value="String(profile.timeoutMs)" @update:model-value="patch({ timeoutMs: Math.min(120000, Math.max(3000, Number($event) || 30000)) })" /></label>
        <div class="flex items-center gap-2">
          <QdButton size="sm" variant="secondary" :loading="busy" @click="test">测试连接</QdButton>
          <QdButton size="sm" variant="ghost" class="text-destructive" :disabled="busy" @click="deleteOpen = true"><Trash2 class="w-4 h-4" /> 删除配置</QdButton>
        </div>
        <p v-if="result" class="break-words whitespace-pre-wrap" :class="result.ok ? 'text-success' : 'text-destructive'">{{ result.message }}</p>
      </div>
    </section>
    <section class="space-y-2 border-t border-border pt-3">
      <div class="font-medium">场景分配</div>
      <div v-for="scene in sceneOptions" :key="scene.value" class="flex items-center justify-between gap-2">
        <span class="shrink-0">{{ scene.label }}</span>
        <QdSelect :model-value="store.settings.serviceScenes[scene.value] || 'none'" :options="optionsFor(scene.value)" class="w-52 max-w-[60%]" @update:model-value="assign(scene.value, $event)" />
      </div>
      <div class="flex items-center justify-between gap-2">
        <span>翻译目标语言</span>
        <QdSelect :model-value="store.settings.translationTargetLang" :options="[{value:'auto',label:'自动中英互译'},{value:'zh',label:'始终译为中文'},{value:'en',label:'始终译为英文'}]" class="w-52 max-w-[60%]" @update:model-value="store.updateSettings({ translationTargetLang: $event as 'auto'|'zh'|'en' })" />
      </div>
    </section>
    <ConfirmDialog v-model:open="deleteOpen" title="删除服务配置" description="同时删除该配置的本机密钥并解除场景关联。" confirm-label="删除" destructive @confirm="remove" />
  </div>
</template>
