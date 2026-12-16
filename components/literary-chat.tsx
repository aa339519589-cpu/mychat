"use client"

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react"
import type { Conversation } from "@/lib/chat-data"
import type { SearchMode } from "@/lib/search-mode"
import { cacheConversationMessages, deleteConversationRow, deleteAllConversations, lastExcerpt, setConversationPinned, setConversationProject, setConversationStarred, updateConversationTitle, removeCachedMessages } from "@/lib/data"
import { fetchReliableMessages } from "@/lib/data/reliable-messages"
import { reconcileRemoteMessages } from "@/lib/data/remote-message-reconciliation"
import { createClient } from "@/lib/supabase/client"
import { LoginScreen } from "@/components/login-screen"
import type { AppSidebarProps } from "@/components/app-sidebar"
import { useAuthUser } from "@/components/literary-chat/use-auth-user"
import { useChatBootstrap } from "@/components/literary-chat/use-chat-bootstrap"
import { useChatGeneration } from "@/components/literary-chat/use-chat-generation"
import { useConversationRoute } from "@/components/literary-chat/use-conversation-route"
import { synchronizeConversationState } from "@/components/literary-chat/conversation-synchronization"
import { useLiteraryChatLayoutState } from "@/components/literary-chat/layout-state"
import { useMemories } from "@/components/literary-chat/use-memories"
import { useModelSelection } from "@/components/literary-chat/use-model-selection"
import { useProjects } from "@/components/literary-chat/use-projects"
import { LiteraryChatView, type LiteraryChatViewController } from "@/components/literary-chat/literary-chat-view"

const EMPTY_DRAFT_TITLE = "未命名的篇章"
const TOKEN_USAGE_TEST_EMAIL = "339519589@qq.com"
function createDraft(id: string, projectId?: string): Conversation { return { id, title: EMPTY_DRAFT_TITLE, excerpt: "", date: "今日", messages: [], draft: true, projectId } }

function bootstrapMemoryActions(memory: ReturnType<typeof useMemories>) {
  return {
    beginLoad: memory.beginMemoryLoad,
    restore: memory.restoreMemories,
    failLoad: memory.failMemoryLoad,
    reset: memory.resetMemories,
  }
}

function sidebarMemoryState(memory: ReturnType<typeof useMemories>): AppSidebarProps["memory"] {
  return {
    items: memory.memories,
    enabled: memory.memoryEnabled,
    loading: memory.memoryLoading,
    error: memory.memoryError,
    retry: memory.refreshMemories,
    setEnabled: memory.handleMemoryEnabledChange,
    add: memory.handleMemoryAdd,
    edit: memory.handleMemoryEdit,
    delete: memory.handleMemoryDelete,
  }
}

export function LiteraryChat() {
  const user = {id:"local",is_anonymous:true,email:"本机访客"} as import("@supabase/supabase-js").User
  const [workspaceReady,ready]=useState(false)
  const [sending,busy]=useState(false)
  const cancel=useRef<AbortController|null>(null)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeId, setActiveId] = useState("")
  const [hydratingConversationId, setHydratingConversationId] = useState<string | null>(null)
  const [searchMode, setSearchMode] = useState<SearchMode>("off")
  const [historyRetrieval, setHistoryRetrieval] = useState(false)
  const [renderEnabled, setRenderEnabled] = useState(false)
  const layout = useLiteraryChatLayoutState()
  const route = useConversationRoute()
  const loadedRef = useRef<Set<string>>(new Set())
  const draftIdRef = useRef<string | null>(null)
  const rootConversationIdRef = useRef<string | null>(null)
  const conversationsRef = useRef(conversations)
  const activeIdRef = useRef(activeId)
  const resumeHydratedRef = useRef<(id: string) => Promise<boolean>>(() => Promise.resolve(false))
  const activationTokenRef = useRef(0)
  conversationsRef.current = conversations
  activeIdRef.current = activeId
  const showTokenUsage = user?.email?.trim().toLowerCase() === TOKEN_USAGE_TEST_EMAIL

  const memory = useMemories(user)
  const model = useModelSelection({ setSearchMode, setHistoryRetrieval, setRenderEnabled })
  const project = useProjects({ user, draftIdRef, setActiveId, setConversations, setDrawerOpen: layout.setDrawerOpen })
  useEffect(()=>{
    let items: Conversation[]=[]
    try{items=JSON.parse(localStorage.getItem("mychat-threads")||"[]")}catch{}
    if(!items.length)items=[createDraft(crypto.randomUUID())]
    const current=items.find(x=>x.id===route.routeConversationId)||items[0]
    rootConversationIdRef.current=current.id
    draftIdRef.current=current.draft?current.id:null
    setActiveId(current.id);setConversations(items);ready(true)
  },[])
  useEffect(()=>{if(workspaceReady)localStorage.setItem("mychat-threads",JSON.stringify(conversations))},[workspaceReady,conversations])
  async function localSend(text:string){
    if(!active||sending||!text.trim())return
    const key=sessionStorage.getItem('mychat-key')||prompt("Open Math OS API Key（仅当前标签页）")?.trim()
    if(!key)return
    sessionStorage.setItem('mychat-key',key)
    const id=active.id,mid=crypto.randomUUID(),time="此刻",ts=new Date().toISOString()
    const history=[...active.messages,{id:crypto.randomUUID(),role:"user" as const,content:text,time,ts}]
    const draw=(content:string)=>setConversations(old=>old.map(c=>c.id!==id?c:{...c,title:c.draft?text.slice(0,32):c.title,draft:false,excerpt:text.slice(0,60),messages:[...history,{id:mid,role:"assistant" as const,content,time,ts}]}))
    draftIdRef.current=null;busy(true);draw("")
    const controller=new AbortController();cancel.current=controller
    let content=""
    try{
      const r=await fetch("/api/open-chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key,model:model.activeModelId||"moonshotai/kimi-k3.1-pro",messages:history.slice(-60).map(({role,content})=>({role,content}))}),signal:controller.signal})
      if(!r.ok||!r.body){sessionStorage.removeItem("mychat-key");throw Error()}
      const reader=r.body.getReader(),decoder=new TextDecoder();let pending=""
      for(;;){const {value,done}=await reader.read();if(done)break;pending+=decoder.decode(value,{stream:true});const lines=pending.split("\n");pending=lines.pop()||""
      for(const line of lines)if(line.startsWith("data:"))try{content+=JSON.parse(line.slice(5)).choices?.[0]?.delta?.content||""}catch{}
      draw(content)}
      if(!content)draw("未收到正文，请重试。")
    }catch{draw(content||(controller.signal.aborted?"已停止":"请求失败，请检查密钥或网络。"))}finally{busy(false)}
  }
  const handleGitHubCallback = useEffectEvent(() => {
    const github = new URLSearchParams(window.location.search).get("github")
    if (!github) return
    if (github === "connected") layout.setCodeOpen(true)
    route.replaceConversation(route.routeConversationId)
  })
  useEffect(() => { handleGitHubCallback() }, [])

  const active = useMemo(() => conversations.find(conversation => conversation.id === activeId), [conversations, activeId])
  const authorityReady = workspaceReady && hydratingConversationId !== activeId
  const generation = useChatGeneration({
    user,
    active,
    activeId,
    activeTier: model.activeTier,
    activeEndpoint: model.activeEndpoint,
    activeEndpointId: model.activeEndpointId,
    activeModelId: model.activeModelId,
    reasoningEffort: model.reasoningEffort,
    memories: memory.memories,
    memoryEnabled: memory.memoryEnabled,
    searchMode,
    historyRetrieval,
    renderEnabled,
    showTokenUsage,
    authorityReady,
    setActiveId,
    setConversations,
    setMemories: memory.setMemories,
    setOpenArtifactId: layout.setOpenArtifactId,
    loadedRef,
    draftIdRef,
    getProjectContext: project.getProjectContext,
    onConversationCreated: id => {
      const pendingDraft = conversationsRef.current.find(conversation => conversation.draft && conversation.id !== id && conversation.messages.length === 0)
      draftIdRef.current = pendingDraft?.id ?? null
      if (activeIdRef.current !== id) return
      rootConversationIdRef.current = id
      route.replaceConversation(id)
    },
  })
  resumeHydratedRef.current = id => generation.resumeGenerationIfNeeded(id)

  const activeProject = useMemo(() => project.projects.find(item => item.id === active?.projectId) ?? null, [project.projects, active?.projectId])
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => { const element = scrollRef.current; if (element) element.scrollTo({ top: element.scrollHeight, behavior: "smooth" }) }, [active?.messages?.length, activeId])
  useEffect(() => {
    if (!active?.messages.length) return
    const timer = window.setTimeout(() => cacheConversationMessages(active.id, active.messages), 350)
    return () => window.clearTimeout(timer)
  }, [active?.id, active?.messages])
  useEffect(() => {
    const persist = () => { const conversation = conversationsRef.current.find(item => item.id === activeId); if (conversation?.messages.length) cacheConversationMessages(conversation.id, conversation.messages) }
    const onVisibilityChange = () => { if (document.visibilityState === "hidden") persist() }
    window.addEventListener("pagehide", persist)
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => { window.removeEventListener("pagehide", persist); document.removeEventListener("visibilitychange", onVisibilityChange); persist() }
  }, [activeId])

  async function activateConversation(id: string) {
    const activationToken = ++activationTokenRef.current
    setActiveId(id); layout.setDrawerOpen(false); layout.setOpenArtifactId(null)
    setHydratingConversationId(null)
  }
  function handleSelect(id: string) { const conversation = conversationsRef.current.find(item => item.id === id); route.openConversation(conversation?.draft ? null : id); void activateConversation(id) }
  const syncConversationRoute = useEffectEvent(() => {
    if (!workspaceReady) return
    const items = conversationsRef.current
    // Explicit URL wins. Otherwise stay on the current root (usually a blank draft).
    const target = route.routeConversationId
      ? items.find(item => !item.draft && item.id === route.routeConversationId)
      : items.find(item => item.id === rootConversationIdRef.current)
    if (target) {
      if (target.id !== activeId) void activateConversation(target.id)
      return
    }
    // No matching root — keep a blank draft in focus instead of jumping to history.
    const existingDraft = items.find(item => item.draft && item.messages.length === 0)
    if (existingDraft) {
      rootConversationIdRef.current = existingDraft.id
      draftIdRef.current = existingDraft.id
      route.replaceConversation(null)
      if (existingDraft.id !== activeId) {
        setActiveId(existingDraft.id)
        activationTokenRef.current += 1
        setHydratingConversationId(null)
      }
      return
    }
    const id = crypto.randomUUID()
    const draft = createDraft(id)
    draftIdRef.current = id
    rootConversationIdRef.current = id
    setConversations(previous => [draft, ...previous.filter(item => item.id !== id)])
    route.replaceConversation(null)
    setActiveId(id)
    activationTokenRef.current += 1
    setHydratingConversationId(null)
  })
  useEffect(() => { syncConversationRoute() }, [route.routeConversationId, workspaceReady])

  async function handleDelete(id: string) {
    const task = generation.generationByConversation[id]
    if (task?.status === "running" || hydratingConversationId === id) return
    try { await deleteConversationRow(id) } catch { return }
    loadedRef.current.delete(id)
    if (draftIdRef.current === id) draftIdRef.current = null
    const remaining = conversationsRef.current.filter(conversation => conversation.id !== id)
    if (remaining.length === 0) {
      const draftId = crypto.randomUUID(); draftIdRef.current = draftId; rootConversationIdRef.current = draftId
      setConversations([createDraft(draftId)]); setActiveId(draftId); activationTokenRef.current += 1; setHydratingConversationId(null); route.replaceConversation(null); return
    }
    setConversations(remaining)
    if (activeId !== id) return
    // After deleting the active chat, open a blank draft rather than the next history item.
    const existingDraft = remaining.find(conversation => conversation.draft && conversation.messages.length === 0)
    if (existingDraft) {
      rootConversationIdRef.current = existingDraft.id
      draftIdRef.current = existingDraft.id
      route.replaceConversation(null)
      setActiveId(existingDraft.id)
      activationTokenRef.current += 1
      setHydratingConversationId(null)
      return
    }
    const draftId = crypto.randomUUID()
    draftIdRef.current = draftId
    rootConversationIdRef.current = draftId
    setConversations(previous => [createDraft(draftId), ...previous])
    route.replaceConversation(null)
    setActiveId(draftId)
    activationTokenRef.current += 1
    setHydratingConversationId(null)
  }

  function handleNew() {
    if (!user) return
    layout.setDrawerOpen(false); layout.setOpenArtifactId(null)
    const existingDraftId = draftIdRef.current
    const existingDraft = existingDraftId ? conversationsRef.current.find(conversation => conversation.id === existingDraftId) : undefined
    if (existingDraft && existingDraft.messages.length === 0) { rootConversationIdRef.current = existingDraft.id; route.openConversation(null); setActiveId(existingDraft.id); activationTokenRef.current += 1; setHydratingConversationId(null); return }
    const id = crypto.randomUUID(); draftIdRef.current = id; rootConversationIdRef.current = id
    setConversations(previous => [createDraft(id), ...previous]); route.openConversation(null); setActiveId(id); activationTokenRef.current += 1; setHydratingConversationId(null)
  }
  function handleNewInProject(projectId: string) { const id = project.handleNewInProject(projectId); if (!id) return; rootConversationIdRef.current = id; layout.setOpenArtifactId(null); route.openConversation(null) }
  function handleToggleStar(id: string) { const current = conversationsRef.current.find(item => item.id === id); if (!current) return; const starred = !current.starred; setConversations(previous => previous.map(conversation => conversation.id === id ? { ...conversation, starred } : conversation)); setConversationStarred(id, starred) }
  function handleTogglePin(id: string) { const current = conversationsRef.current.find(item => item.id === id); if (!current) return; const pinned = !current.pinned; setConversations(previous => previous.map(conversation => conversation.id === id ? { ...conversation, pinned } : conversation)); setConversationPinned(id, pinned) }
  function handleRename(id: string, title: string) { const nextTitle = title.trim(); if (!nextTitle) return; setConversations(previous => previous.map(conversation => conversation.id === id ? { ...conversation, title: nextTitle } : conversation)); updateConversationTitle(id, nextTitle) }
  function handleMove(id: string, projectId: string | null) { setConversations(previous => previous.map(conversation => conversation.id === id ? { ...conversation, projectId } : conversation)); setConversationProject(id, projectId) }
  async function handleLogout() { sessionStorage.removeItem("mychat-key");location.reload() }
  async function handleDeleteAll() { await deleteAllConversations(); for (const conversation of conversationsRef.current) removeCachedMessages(conversation.id); const id = crypto.randomUUID(); activationTokenRef.current += 1; loadedRef.current.clear(); draftIdRef.current = id; rootConversationIdRef.current = id; setHydratingConversationId(null); setConversations([createDraft(id)]); setActiveId(id); route.openConversation(null) }

  const sidebar: AppSidebarProps = {
    conversation: { items: conversations, activeId, select: handleSelect, create: handleNew, delete: handleDelete, deleteAll: handleDeleteAll, toggleStar: handleToggleStar, togglePin: handleTogglePin, rename: handleRename, move: handleMove },
    memory: sidebarMemoryState(memory),
    project: { items: project.projects, create: project.handleProjectCreate, rename: project.handleProjectRename, setInstructions: project.handleProjectInstructions, delete: project.handleProjectDelete, createConversation: handleNewInProject, loadFiles: project.handleLoadProjectFiles, addFile: project.handleAddProjectFile, deleteFile: project.handleDeleteProjectFile, loadMemories: project.handleLoadProjectMemories, addMemory: project.handleAddProjectMemory, editMemory: project.handleEditProjectMemory, deleteMemory: project.handleDeleteProjectMemory },
    model: { catalog: model.catalog, activeModelId: model.activeModelId, selectModel: model.handleModelSelect, endpoints: model.modelEndpoints, activeId: model.activeEndpointId, select: model.handleEndpointSelect, created: model.handleEndpointCreated, updated: model.handleEndpointUpdated, deleted: model.handleEndpointDeleted },
    session: { email: user?.email ?? "", logout: handleLogout, openCode: () => { layout.setDrawerOpen(false); layout.setCodeOpen(true) }, openArtifacts: () => { layout.setDrawerOpen(false); layout.setArtifactLibraryOpen(true) } },
  }

  if (!workspaceReady) return <div className="h-dvh w-full bg-background paper-grain" />
  if (!user) return <LoginScreen />
  const controller: LiteraryChatViewController = {
    session: { user },
    conversation: { active, activeProject, projects: project.projects, actions: { rename: handleRename, delete: handleDelete, toggleStar: handleToggleStar, togglePin: handleTogglePin, move: handleMove } },
    sidebar,
    layout,
    chat: {
      scrollRef,
      messages: { showTokenUsage, onRegenerate: generation.handleRegenerate, onEditUserMessage: generation.handleEditUserMessage, onRegenerateFromUser: generation.handleRegenerateFromUser, isLoading: !authorityReady || sending, onOpenArtifact: layout.setOpenArtifactId, openArtifactId: layout.openArtifactId },
      input: { onSend: localSend, activeTier: model.activeTier, onTierChange: model.handleTierChange, models: model.catalog, endpoints: model.modelEndpoints, activeModelId: model.activeModelId, activeModel: model.activeModel, activeEndpointId: model.activeEndpointId, activeEndpoint: model.activeEndpoint, onModelChange: model.handleModelSelect, onEndpointChange: model.handleEndpointSelect, reasoningEffort: model.reasoningEffort, onReasoningChange: model.setReasoningEffort, searchMode, onSearchModeChange: setSearchMode, historyRetrieval, onHistoryRetrievalChange: setHistoryRetrieval, renderEnabled, onRenderEnabledChange: setRenderEnabled, disabled: !authorityReady, isLoading: sending, onStop: ()=>cancel.current?.abort() },
    },
  }
  return <LiteraryChatView controller={controller} />
}
