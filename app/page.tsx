'use client'

import React, { useState, useEffect, useCallback, useRef } from 'react'
import { callAIAgent } from '@/lib/aiAgent'
import { parseLLMJson } from '@/lib/jsonParser'
import { useRAGKnowledgeBase } from '@/lib/ragKnowledgeBase'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Switch } from '@/components/ui/switch'
import { Skeleton } from '@/components/ui/skeleton'
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose } from '@/components/ui/dialog'
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from '@/components/ui/table'
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible'
import {
  Loader2, Send, Bug, ChevronDown, ChevronUp, Search, Plus, Trash2, Edit, Filter,
  AlertTriangle, AlertCircle, Info, Check, X, Upload, FileText, Settings, LayoutDashboard,
  BookOpen, Bell, Eye, RefreshCw, ChevronRight, Shield, Zap, Copy
} from 'lucide-react'
import { copyToClipboard } from '@/lib/clipboard'

// ===== CONSTANTS =====
const MANAGER_AGENT_ID = '6999610e8cfc4d116987bc9e'
const SLACK_NOTIFIER_AGENT_ID = '699961211b86f70befdb23a1'
const RAG_ID = '699960d4e12ce168202fd56d'
const STORAGE_KEY = 'bugflow_triaged_bugs'
const RULES_STORAGE_KEY = 'bugflow_routing_rules'

// ===== INTERFACES =====
interface TriageResult {
  severity?: string
  priority?: string
  severity_reasoning?: string
  priority_reasoning?: string
  root_cause_summary?: string
  probable_root_cause?: string
  recommended_fix?: string
  risk_assessment?: string
  affected_components?: string
  suggested_slack_channel?: string
  suggested_team_members?: string
  similar_issues?: string
}

interface SlackResult {
  notification_status?: string
  channel_notified?: string
  members_notified?: string
  message_preview?: string
  error_details?: string
}

interface TriagedBug {
  id: string
  title: string
  description: string
  stackTrace: string
  environment: string
  reproSteps: string
  relatedCommits: string
  triageResult: TriageResult
  status: 'Open' | 'Notified' | 'Resolved'
  createdAt: string
  slackChannel?: string
}

interface RoutingRule {
  id: string
  field: string
  operator: string
  value: string
  targetChannel: string
  targetMembers: string
}

interface BugFormData {
  title: string
  description: string
  stackTrace: string
  environment: string
  reproSteps: string
  relatedCommits: string
}

// ===== HELPERS =====
function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 9)
}

function getSeverityColor(severity?: string): string {
  const s = (severity ?? '').toLowerCase()
  if (s.includes('critical')) return 'bg-destructive text-destructive-foreground'
  if (s.includes('high')) return 'bg-orange-600 text-white'
  if (s.includes('medium')) return 'bg-yellow-600 text-white'
  if (s.includes('low')) return 'bg-green-600 text-white'
  return 'bg-muted text-muted-foreground'
}

function getPriorityColor(priority?: string): string {
  const p = (priority ?? '').toLowerCase()
  if (p.includes('p0')) return 'bg-destructive text-destructive-foreground'
  if (p.includes('p1')) return 'bg-orange-600 text-white'
  if (p.includes('p2')) return 'bg-yellow-600 text-white'
  if (p.includes('p3')) return 'bg-green-600 text-white'
  return 'bg-muted text-muted-foreground'
}

function getStatusColor(status: string): string {
  if (status === 'Notified') return 'bg-blue-600 text-white'
  if (status === 'Resolved') return 'bg-green-600 text-white'
  return 'bg-muted text-muted-foreground'
}

function formatDate(dateStr: string): string {
  try {
    return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch {
    return dateStr
  }
}

function truncateText(text: string, maxLen: number): string {
  if (!text) return ''
  return text.length > maxLen ? text.substring(0, maxLen) + '...' : text
}

// ===== MARKDOWN RENDERER =====
function formatInline(text: string) {
  const parts = text.split(/\*\*(.*?)\*\*/g)
  if (parts.length === 1) return text
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <strong key={i} className="font-semibold">{part}</strong>
    ) : (
      <span key={i}>{part}</span>
    )
  )
}

function renderMarkdown(text: string) {
  if (!text) return null
  return (
    <div className="space-y-2">
      {text.split('\n').map((line, i) => {
        if (line.startsWith('### ')) return <h4 key={i} className="font-semibold text-sm mt-3 mb-1">{line.slice(4)}</h4>
        if (line.startsWith('## ')) return <h3 key={i} className="font-semibold text-base mt-3 mb-1">{line.slice(3)}</h3>
        if (line.startsWith('# ')) return <h2 key={i} className="font-bold text-lg mt-4 mb-2">{line.slice(2)}</h2>
        if (line.startsWith('- ') || line.startsWith('* ')) return <li key={i} className="ml-4 list-disc text-sm">{formatInline(line.slice(2))}</li>
        if (/^\d+\.\s/.test(line)) return <li key={i} className="ml-4 list-decimal text-sm">{formatInline(line.replace(/^\d+\.\s/, ''))}</li>
        if (!line.trim()) return <div key={i} className="h-1" />
        return <p key={i} className="text-sm leading-relaxed">{formatInline(line)}</p>
      })}
    </div>
  )
}

// ===== LOCAL STORAGE HELPERS =====
function loadBugs(): TriagedBug[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function saveBugs(bugs: TriagedBug[]) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bugs))
  } catch {
    /* ignore quota errors */
  }
}

function loadRules(): RoutingRule[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = localStorage.getItem(RULES_STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function saveRules(rules: RoutingRule[]) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(rules))
  } catch {
    /* ignore quota errors */
  }
}

// ===== SAMPLE DATA =====
const SAMPLE_BUGS: TriagedBug[] = [
  {
    id: 'sample1',
    title: 'Payment Gateway Timeout in Production',
    description: 'Users are experiencing 504 Gateway Timeout errors when processing payments during peak hours. The issue affects roughly 15% of transactions.',
    stackTrace: 'TimeoutError: Payment gateway did not respond within 30000ms\n  at PaymentService.processPayment (/app/services/payment.ts:142)\n  at OrderController.checkout (/app/controllers/order.ts:87)',
    environment: 'Production',
    reproSteps: '1. Add items to cart\n2. Proceed to checkout\n3. Enter payment details\n4. Click Pay Now during peak hours (2-4pm EST)',
    relatedCommits: 'abc123, def456',
    triageResult: {
      severity: 'Critical',
      priority: 'P0',
      severity_reasoning: 'Payment processing failures directly impact revenue and customer trust. 15% failure rate during peak hours indicates a significant production issue.',
      priority_reasoning: 'Immediate action required - revenue-impacting issue in production affecting a substantial portion of users.',
      root_cause_summary: 'The payment gateway connection pool is being exhausted during peak traffic, causing timeouts. The current pool size of 10 connections is insufficient for concurrent peak load.',
      probable_root_cause: 'Insufficient connection pool size for the payment gateway client combined with no circuit breaker pattern implementation.',
      recommended_fix: 'Increase connection pool size to 50, implement circuit breaker pattern with fallback to secondary payment processor, add request queuing for burst traffic.',
      risk_assessment: 'High risk if not fixed - continued revenue loss estimated at $12K/hour during peak periods. Customer churn risk increases with each failed transaction.',
      affected_components: 'PaymentService, OrderController, PaymentGatewayClient',
      suggested_slack_channel: '#payments-critical',
      suggested_team_members: 'john.doe, jane.smith, ops-team',
      similar_issues: 'ISSUE-1234: Payment timeout during Black Friday 2024 (resolved by scaling). ISSUE-987: Gateway connection leak in v2.3.'
    },
    status: 'Notified',
    createdAt: '2025-02-20T14:30:00Z',
    slackChannel: '#payments-critical'
  },
  {
    id: 'sample2',
    title: 'Memory Leak in Dashboard WebSocket Handler',
    description: 'The admin dashboard shows steadily increasing memory usage after 4-6 hours of operation. Node.js process eventually OOMs.',
    stackTrace: 'FATAL ERROR: CALL_AND_RETRY_LAST Allocation failed - JavaScript heap out of memory\n  at WebSocketHandler.onMessage (/app/ws/handler.ts:55)',
    environment: 'Staging',
    reproSteps: '1. Open admin dashboard\n2. Leave it open for 4-6 hours\n3. Monitor memory usage in production metrics',
    relatedCommits: 'ghi789',
    triageResult: {
      severity: 'High',
      priority: 'P1',
      severity_reasoning: 'Memory leak leads to eventual OOM crash. While currently in staging, this pattern would cause production outages if deployed.',
      priority_reasoning: 'Should be resolved before next production deployment. Not immediately impacting users but blocks release.',
      root_cause_summary: 'WebSocket event listeners are being registered on each reconnection without cleaning up previous listeners, causing unbounded memory growth.',
      probable_root_cause: 'Missing cleanup in WebSocket reconnection logic - addEventListener without corresponding removeEventListener.',
      recommended_fix: 'Implement proper WebSocket lifecycle management with listener cleanup on disconnect. Use WeakRef for event handler references.',
      risk_assessment: 'Medium risk - currently isolated to staging but will cause production crashes if deployed. Estimated 6-hour window before OOM in production.',
      affected_components: 'WebSocketHandler, DashboardConnection, EventEmitter',
      suggested_slack_channel: '#frontend-team',
      suggested_team_members: 'alice.dev, bob.frontend',
      similar_issues: 'ISSUE-765: WebSocket memory leak in chat module (similar pattern, fixed in v3.1).'
    },
    status: 'Open',
    createdAt: '2025-02-19T09:15:00Z'
  },
  {
    id: 'sample3',
    title: 'CSS Rendering Glitch on Safari Mobile',
    description: 'The navigation menu overlaps with content on Safari iOS 17. Minor visual issue.',
    stackTrace: '',
    environment: 'Production',
    reproSteps: '1. Open the app on Safari iOS 17\n2. Scroll down on any page\n3. Open the hamburger menu',
    relatedCommits: '',
    triageResult: {
      severity: 'Low',
      priority: 'P3',
      severity_reasoning: 'Cosmetic issue with a simple workaround (close and reopen menu). Does not block any functionality.',
      priority_reasoning: 'Low impact, affects only a subset of mobile users. Can be addressed in the next regular sprint.',
      root_cause_summary: 'Safari iOS 17 has a known rendering bug with position: sticky elements inside flex containers.',
      probable_root_cause: 'Safari-specific CSS rendering behavior for sticky positioning within flexbox.',
      recommended_fix: 'Apply -webkit-sticky fallback and add will-change: transform to the nav container.',
      risk_assessment: 'Minimal risk - cosmetic only, no data or functionality impact.',
      affected_components: 'NavigationMenu, MobileLayout',
      suggested_slack_channel: '#frontend-team',
      suggested_team_members: 'bob.frontend',
      similar_issues: 'No similar issues found.'
    },
    status: 'Resolved',
    createdAt: '2025-02-18T16:45:00Z'
  }
]

const SAMPLE_RULES: RoutingRule[] = [
  { id: 'rule1', field: 'severity', operator: 'equals', value: 'Critical', targetChannel: '#incidents-critical', targetMembers: 'oncall-team, engineering-lead' },
  { id: 'rule2', field: 'priority', operator: 'equals', value: 'P0', targetChannel: '#incidents-critical', targetMembers: 'oncall-team, cto' },
  { id: 'rule3', field: 'environment', operator: 'equals', value: 'Production', targetChannel: '#production-alerts', targetMembers: 'ops-team' },
]

// ===== ERROR BOUNDARY =====
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, error: '' }
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error: error.message }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
          <div className="text-center p-8 max-w-md">
            <h2 className="text-xl font-semibold mb-2">Something went wrong</h2>
            <p className="text-muted-foreground mb-4 text-sm">{this.state.error}</p>
            <button onClick={() => this.setState({ hasError: false, error: '' })} className="px-4 py-2 bg-primary text-primary-foreground rounded-md text-sm">Try again</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

// ===== EXPANDABLE SECTION COMPONENT =====
function ExpandableSection({ title, icon, children, defaultOpen = false }: { title: string; icon: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <button className="flex items-center justify-between w-full p-3 rounded-lg hover:bg-secondary/50 transition-colors text-left">
          <div className="flex items-center gap-2">
            {icon}
            <span className="font-medium text-sm">{title}</span>
          </div>
          {open ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="px-3 pb-3 pt-1">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}

// ===== BUG SUBMISSION SCREEN =====
function BugSubmissionScreen({
  formData,
  setFormData,
  onSubmit,
  loading,
  error,
  sampleMode,
}: {
  formData: BugFormData
  setFormData: React.Dispatch<React.SetStateAction<BugFormData>>
  onSubmit: () => void
  loading: boolean
  error: string | null
  sampleMode: boolean
}) {
  useEffect(() => {
    if (sampleMode) {
      setFormData({
        title: 'Payment Gateway Timeout in Production',
        description: 'Users are experiencing 504 Gateway Timeout errors when processing payments during peak hours. The issue affects roughly 15% of transactions and is causing revenue loss.',
        stackTrace: 'TimeoutError: Payment gateway did not respond within 30000ms\n  at PaymentService.processPayment (/app/services/payment.ts:142)\n  at OrderController.checkout (/app/controllers/order.ts:87)\n  at async Router.handle (/node_modules/express/lib/router.js:45)',
        environment: 'Production',
        reproSteps: '1. Add items to cart\n2. Proceed to checkout\n3. Enter payment details\n4. Click Pay Now during peak hours (2-4pm EST)\n5. Observe 504 timeout error',
        relatedCommits: 'abc123, def456',
      })
    }
  }, [sampleMode, setFormData])

  if (loading) {
    return (
      <div className="flex justify-center py-8 px-4">
        <Card className="w-full max-w-[720px] shadow-xl border-border bg-card">
          <CardHeader>
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-10 rounded-lg bg-muted" />
              <div className="space-y-2">
                <Skeleton className="h-5 w-48 bg-muted" />
                <Skeleton className="h-3 w-72 bg-muted" />
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            <Skeleton className="h-10 w-full bg-muted" />
            <Skeleton className="h-24 w-full bg-muted" />
            <Skeleton className="h-32 w-full bg-muted" />
            <Skeleton className="h-10 w-full bg-muted" />
            <Skeleton className="h-20 w-full bg-muted" />
            <Skeleton className="h-10 w-full bg-muted" />
            <div className="flex items-center justify-center gap-3 py-4">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
              <span className="text-sm text-muted-foreground">AI is analyzing your bug report...</span>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="flex justify-center py-8 px-4">
      <Card className="w-full max-w-[720px] shadow-xl border-border bg-card">
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-primary/10">
              <Bug className="h-6 w-6 text-primary" />
            </div>
            <div>
              <CardTitle className="text-xl tracking-tight">Submit Bug Report</CardTitle>
              <CardDescription>Provide bug details for AI-powered triage and classification</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="bug-title" className="text-sm font-medium">Bug Title <span className="text-destructive">*</span></Label>
            <Input id="bug-title" placeholder="Brief, descriptive bug title" value={formData.title} onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))} className="bg-input border-border" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="bug-desc" className="text-sm font-medium">Description <span className="text-destructive">*</span></Label>
            <Textarea id="bug-desc" placeholder="Detailed description of the bug, including user impact and frequency..." rows={5} value={formData.description} onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))} className="bg-input border-border" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="bug-stack" className="text-sm font-medium">Stack Trace / Error Logs</Label>
            <Textarea id="bug-stack" placeholder="Paste stack traces or error logs here..." rows={6} value={formData.stackTrace} onChange={(e) => setFormData(prev => ({ ...prev, stackTrace: e.target.value }))} className="bg-input border-border font-mono text-xs" />
          </div>
          <div className="space-y-2">
            <Label className="text-sm font-medium">Environment</Label>
            <Select value={formData.environment} onValueChange={(val) => setFormData(prev => ({ ...prev, environment: val }))}>
              <SelectTrigger className="bg-input border-border">
                <SelectValue placeholder="Select environment" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Production">Production</SelectItem>
                <SelectItem value="Staging">Staging</SelectItem>
                <SelectItem value="Dev">Dev</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="bug-repro" className="text-sm font-medium">Reproduction Steps</Label>
            <Textarea id="bug-repro" placeholder="Step-by-step instructions to reproduce the bug..." rows={4} value={formData.reproSteps} onChange={(e) => setFormData(prev => ({ ...prev, reproSteps: e.target.value }))} className="bg-input border-border" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="bug-commits" className="text-sm font-medium">Related Commits / PRs</Label>
            <Input id="bug-commits" placeholder="e.g. abc123, def456 (comma-separated)" value={formData.relatedCommits} onChange={(e) => setFormData(prev => ({ ...prev, relatedCommits: e.target.value }))} className="bg-input border-border" />
          </div>

          {error && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/30">
              <AlertCircle className="h-4 w-4 text-destructive flex-shrink-0" />
              <p className="text-sm text-destructive">{error}</p>
              <Button variant="ghost" size="sm" onClick={onSubmit} className="ml-auto text-xs">Retry</Button>
            </div>
          )}
        </CardContent>
        <CardFooter>
          <Button onClick={onSubmit} disabled={loading || !formData.title.trim() || !formData.description.trim()} className="w-full bg-primary hover:bg-primary/90 text-primary-foreground" size="lg">
            <Zap className="mr-2 h-4 w-4" /> Triage Bug
          </Button>
        </CardFooter>
      </Card>
    </div>
  )
}

// ===== TRIAGE REVIEW SCREEN =====
function TriageReviewScreen({
  bug,
  onNotify,
  notifyLoading,
  notifyStatus,
  slackResult,
  onUpdateBug,
  rules,
}: {
  bug: TriagedBug | null
  onNotify: (channel: string, members: string, bugTitle: string, triage: TriageResult) => void
  notifyLoading: boolean
  notifyStatus: string | null
  slackResult: SlackResult | null
  onUpdateBug: (bug: TriagedBug) => void
  rules: RoutingRule[]
}) {
  const [slackChannel, setSlackChannel] = useState('')
  const [slackMembers, setSlackMembers] = useState('')
  const [editingClassification, setEditingClassification] = useState(false)
  const [editSeverity, setEditSeverity] = useState('')
  const [editPriority, setEditPriority] = useState('')

  useEffect(() => {
    if (bug?.triageResult) {
      const t = bug.triageResult
      let matchedChannel = t.suggested_slack_channel ?? ''
      let matchedMembers = t.suggested_team_members ?? ''

      if (Array.isArray(rules) && rules.length > 0) {
        for (const rule of rules) {
          let fieldVal = ''
          if (rule.field === 'severity') fieldVal = t.severity ?? ''
          else if (rule.field === 'priority') fieldVal = t.priority ?? ''
          else if (rule.field === 'environment') fieldVal = bug.environment ?? ''

          const match = rule.operator === 'equals'
            ? fieldVal.toLowerCase() === rule.value.toLowerCase()
            : fieldVal.toLowerCase().includes(rule.value.toLowerCase())

          if (match) {
            matchedChannel = rule.targetChannel || matchedChannel
            matchedMembers = rule.targetMembers || matchedMembers
            break
          }
        }
      }

      setSlackChannel(matchedChannel)
      setSlackMembers(matchedMembers)
      setEditSeverity(t.severity ?? '')
      setEditPriority(t.priority ?? '')
    }
  }, [bug, rules])

  if (!bug) {
    return (
      <div className="flex flex-col items-center justify-center h-full py-20">
        <div className="p-4 rounded-full bg-muted mb-4">
          <Eye className="h-8 w-8 text-muted-foreground" />
        </div>
        <h3 className="text-lg font-semibold mb-2">No Triage to Review</h3>
        <p className="text-muted-foreground text-sm text-center max-w-sm">Submit a bug report first, and the AI triage results will appear here for your review.</p>
      </div>
    )
  }

  const t = bug.triageResult

  const handleSaveClassification = () => {
    const updatedBug: TriagedBug = {
      ...bug,
      triageResult: { ...bug.triageResult, severity: editSeverity, priority: editPriority }
    }
    onUpdateBug(updatedBug)
    setEditingClassification(false)
  }

  return (
    <ScrollArea className="h-[calc(100vh-1px)]">
      <div className="flex flex-col lg:flex-row gap-6 p-6">
        {/* Left column */}
        <div className="flex-[3] space-y-1">
          <h2 className="text-lg font-bold tracking-tight mb-3 flex items-center gap-2">
            <Shield className="h-5 w-5 text-primary" />
            {bug.title}
          </h2>

          <Card className="bg-card border-border shadow-lg">
            <CardContent className="p-0">
              <ExpandableSection title="Summary" icon={<Info className="h-4 w-4 text-primary" />} defaultOpen={true}>
                <div className="text-sm text-foreground">{renderMarkdown(t?.root_cause_summary ?? 'No summary available.')}</div>
              </ExpandableSection>
              <Separator />
              <ExpandableSection title="Probable Root Cause" icon={<Search className="h-4 w-4 text-orange-400" />} defaultOpen={true}>
                <div className="text-sm text-foreground">{renderMarkdown(t?.probable_root_cause ?? 'Not determined.')}</div>
              </ExpandableSection>
              <Separator />
              <ExpandableSection title="Recommended Fix Direction" icon={<Zap className="h-4 w-4 text-green-400" />} defaultOpen={true}>
                <div className="text-sm text-foreground">{renderMarkdown(t?.recommended_fix ?? 'No recommendation yet.')}</div>
              </ExpandableSection>
              <Separator />
              <ExpandableSection title="Risk Assessment" icon={<AlertTriangle className="h-4 w-4 text-yellow-400" />}>
                <div className="text-sm text-foreground">{renderMarkdown(t?.risk_assessment ?? 'No risk assessment available.')}</div>
              </ExpandableSection>
              <Separator />
              <ExpandableSection title="Affected Components" icon={<LayoutDashboard className="h-4 w-4 text-blue-400" />}>
                <div className="text-sm text-foreground">{renderMarkdown(t?.affected_components ?? 'Not specified.')}</div>
              </ExpandableSection>
              <Separator />
              <ExpandableSection title="Similar Issues" icon={<Copy className="h-4 w-4 text-purple-400" />}>
                <div className="text-sm text-foreground">{renderMarkdown(t?.similar_issues ?? 'No similar issues found.')}</div>
              </ExpandableSection>
            </CardContent>
          </Card>
        </div>

        {/* Right column */}
        <div className="flex-[2] space-y-4">
          {/* Classification card */}
          <Card className="bg-card border-border shadow-lg">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-semibold">Classification</CardTitle>
                <Button variant="ghost" size="sm" onClick={() => setEditingClassification(!editingClassification)} className="text-xs h-7">
                  <Edit className="h-3 w-3 mr-1" /> {editingClassification ? 'Cancel' : 'Edit'}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {editingClassification ? (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Severity</Label>
                    <Select value={editSeverity} onValueChange={setEditSeverity}>
                      <SelectTrigger className="bg-input border-border h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Critical">Critical</SelectItem>
                        <SelectItem value="High">High</SelectItem>
                        <SelectItem value="Medium">Medium</SelectItem>
                        <SelectItem value="Low">Low</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Priority</Label>
                    <Select value={editPriority} onValueChange={setEditPriority}>
                      <SelectTrigger className="bg-input border-border h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="P0">P0</SelectItem>
                        <SelectItem value="P1">P1</SelectItem>
                        <SelectItem value="P2">P2</SelectItem>
                        <SelectItem value="P3">P3</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Button size="sm" onClick={handleSaveClassification} className="w-full bg-primary text-primary-foreground h-8 text-xs">
                    <Check className="h-3 w-3 mr-1" /> Save Changes
                  </Button>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-3">
                    <div className="space-y-1">
                      <p className="text-xs text-muted-foreground">Severity</p>
                      <Badge className={getSeverityColor(t?.severity)}>{t?.severity ?? 'Unknown'}</Badge>
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs text-muted-foreground">Priority</p>
                      <Badge className={getPriorityColor(t?.priority)}>{t?.priority ?? 'Unknown'}</Badge>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div>
                      <p className="text-xs text-muted-foreground mb-1">Severity Reasoning</p>
                      <p className="text-xs text-foreground leading-relaxed">{t?.severity_reasoning ?? 'No reasoning provided.'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground mb-1">Priority Reasoning</p>
                      <p className="text-xs text-foreground leading-relaxed">{t?.priority_reasoning ?? 'No reasoning provided.'}</p>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* Notification card */}
          <Card className="bg-card border-border shadow-lg">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Bell className="h-4 w-4 text-primary" />
                Slack Notification
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="slack-channel" className="text-xs">Target Channel <span className="text-destructive">*</span></Label>
                <Input id="slack-channel" placeholder="#channel-name" value={slackChannel} onChange={(e) => setSlackChannel(e.target.value)} className="bg-input border-border h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="slack-members" className="text-xs">Notify Members (comma-separated)</Label>
                <Input id="slack-members" placeholder="john.doe, jane.smith" value={slackMembers} onChange={(e) => setSlackMembers(e.target.value)} className="bg-input border-border h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Message Preview</p>
                <div className="p-3 rounded-lg bg-secondary/50 text-xs text-foreground border border-border max-h-32 overflow-y-auto">
                  <p className="font-semibold mb-1">[{t?.severity ?? 'Unknown'} / {t?.priority ?? 'Unknown'}] {bug.title}</p>
                  <p className="text-muted-foreground mb-1">Root Cause: {truncateText(t?.root_cause_summary ?? '', 120)}</p>
                  <p className="text-muted-foreground">Fix: {truncateText(t?.recommended_fix ?? '', 120)}</p>
                </div>
              </div>

              <Button onClick={() => onNotify(slackChannel, slackMembers, bug.title, t)} disabled={notifyLoading || !slackChannel.trim()} className="w-full bg-primary hover:bg-primary/90 text-primary-foreground" size="sm">
                {notifyLoading ? (
                  <><Loader2 className="mr-2 h-3 w-3 animate-spin" /> Sending...</>
                ) : (
                  <><Send className="mr-2 h-3 w-3" /> Notify Team</>
                )}
              </Button>

              {notifyStatus && (
                <div className={`flex items-start gap-2 p-2 rounded-lg text-xs ${notifyStatus.includes('success') || notifyStatus.includes('sent') ? 'bg-green-900/30 border border-green-700/50 text-green-400' : 'bg-destructive/10 border border-destructive/30 text-destructive'}`}>
                  {notifyStatus.includes('success') || notifyStatus.includes('sent') ? <Check className="h-3 w-3 flex-shrink-0 mt-0.5" /> : <AlertCircle className="h-3 w-3 flex-shrink-0 mt-0.5" />}
                  <span>{notifyStatus}</span>
                </div>
              )}

              {slackResult && (
                <div className="space-y-1 text-xs p-2 rounded-lg bg-secondary/30 border border-border">
                  {slackResult.channel_notified && <p><span className="text-muted-foreground">Channel:</span> {slackResult.channel_notified}</p>}
                  {slackResult.members_notified && <p><span className="text-muted-foreground">Members:</span> {slackResult.members_notified}</p>}
                  {slackResult.message_preview && (
                    <div>
                      <span className="text-muted-foreground">Preview:</span>
                      <p className="mt-1 text-foreground/80">{truncateText(slackResult.message_preview, 200)}</p>
                    </div>
                  )}
                  {slackResult.error_details && <p className="text-destructive"><span className="text-muted-foreground">Error:</span> {slackResult.error_details}</p>}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </ScrollArea>
  )
}

// ===== TRIAGE DASHBOARD SCREEN =====
function TriageDashboardScreen({
  bugs,
  sampleMode,
  onSelectBug,
}: {
  bugs: TriagedBug[]
  sampleMode: boolean
  onSelectBug: (bug: TriagedBug) => void
}) {
  const [filterSeverity, setFilterSeverity] = useState('all')
  const [filterPriority, setFilterPriority] = useState('all')
  const [filterStatus, setFilterStatus] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedBug, setSelectedBug] = useState<TriagedBug | null>(null)

  const displayBugs = sampleMode && bugs.length === 0 ? SAMPLE_BUGS : bugs

  const filtered = displayBugs.filter(b => {
    const sev = b.triageResult?.severity ?? ''
    const pri = b.triageResult?.priority ?? ''
    if (filterSeverity !== 'all' && !sev.toLowerCase().includes(filterSeverity.toLowerCase())) return false
    if (filterPriority !== 'all' && !pri.toLowerCase().includes(filterPriority.toLowerCase())) return false
    if (filterStatus !== 'all' && b.status !== filterStatus) return false
    if (searchQuery.trim() && !b.title.toLowerCase().includes(searchQuery.toLowerCase())) return false
    return true
  })

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-lg font-bold tracking-tight flex items-center gap-2">
          <LayoutDashboard className="h-5 w-5 text-primary" />
          Triage Dashboard
        </h2>
        <Badge variant="outline" className="text-xs">{filtered.length} bug{filtered.length !== 1 ? 's' : ''}</Badge>
      </div>

      {/* Filter bar */}
      <Card className="bg-card border-border">
        <CardContent className="p-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-muted-foreground" />
              <span className="text-xs text-muted-foreground font-medium">Filters:</span>
            </div>
            <Select value={filterSeverity} onValueChange={setFilterSeverity}>
              <SelectTrigger className="bg-input border-border h-8 w-[130px] text-xs">
                <SelectValue placeholder="Severity" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Severity</SelectItem>
                <SelectItem value="Critical">Critical</SelectItem>
                <SelectItem value="High">High</SelectItem>
                <SelectItem value="Medium">Medium</SelectItem>
                <SelectItem value="Low">Low</SelectItem>
              </SelectContent>
            </Select>
            <Select value={filterPriority} onValueChange={setFilterPriority}>
              <SelectTrigger className="bg-input border-border h-8 w-[120px] text-xs">
                <SelectValue placeholder="Priority" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Priority</SelectItem>
                <SelectItem value="P0">P0</SelectItem>
                <SelectItem value="P1">P1</SelectItem>
                <SelectItem value="P2">P2</SelectItem>
                <SelectItem value="P3">P3</SelectItem>
              </SelectContent>
            </Select>
            <Select value={filterStatus} onValueChange={setFilterStatus}>
              <SelectTrigger className="bg-input border-border h-8 w-[120px] text-xs">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="Open">Open</SelectItem>
                <SelectItem value="Notified">Notified</SelectItem>
                <SelectItem value="Resolved">Resolved</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex-1 min-w-[180px]">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
                <Input placeholder="Search bugs..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="bg-input border-border h-8 text-xs pl-7" />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Table */}
      {filtered.length === 0 ? (
        <Card className="bg-card border-border">
          <CardContent className="py-12 text-center">
            <Bug className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
            <h3 className="font-semibold text-sm mb-1">No Bugs Found</h3>
            <p className="text-xs text-muted-foreground">Submit your first bug report to see it appear here, or enable Sample Data to preview.</p>
          </CardContent>
        </Card>
      ) : (
        <Card className="bg-card border-border shadow-lg overflow-hidden">
          <ScrollArea className="w-full">
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <TableHead className="text-xs text-muted-foreground font-semibold">Title</TableHead>
                  <TableHead className="text-xs text-muted-foreground font-semibold w-[90px]">Severity</TableHead>
                  <TableHead className="text-xs text-muted-foreground font-semibold w-[70px]">Priority</TableHead>
                  <TableHead className="text-xs text-muted-foreground font-semibold">Root Cause</TableHead>
                  <TableHead className="text-xs text-muted-foreground font-semibold w-[80px]">Status</TableHead>
                  <TableHead className="text-xs text-muted-foreground font-semibold w-[130px]">Date</TableHead>
                  <TableHead className="text-xs text-muted-foreground font-semibold w-[120px]">Channel</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((b) => (
                  <TableRow key={b.id} className="border-border cursor-pointer hover:bg-secondary/30 transition-colors" onClick={() => setSelectedBug(b)}>
                    <TableCell className="text-sm font-medium max-w-[250px] truncate">{b.title}</TableCell>
                    <TableCell><Badge className={`text-xs ${getSeverityColor(b.triageResult?.severity)}`}>{b.triageResult?.severity ?? '-'}</Badge></TableCell>
                    <TableCell><Badge className={`text-xs ${getPriorityColor(b.triageResult?.priority)}`}>{b.triageResult?.priority ?? '-'}</Badge></TableCell>
                    <TableCell className="text-xs text-muted-foreground max-w-[200px] truncate">{truncateText(b.triageResult?.root_cause_summary ?? '', 60)}</TableCell>
                    <TableCell><Badge className={`text-xs ${getStatusColor(b.status)}`}>{b.status}</Badge></TableCell>
                    <TableCell className="text-xs text-muted-foreground">{formatDate(b.createdAt)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{b.slackChannel ?? b.triageResult?.suggested_slack_channel ?? '-'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </Card>
      )}

      {/* Detail dialog */}
      <Dialog open={!!selectedBug} onOpenChange={(open) => { if (!open) setSelectedBug(null) }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto bg-card border-border">
          {selectedBug && (
            <>
              <DialogHeader>
                <DialogTitle className="text-lg flex items-center gap-2">
                  <Bug className="h-5 w-5 text-primary" />
                  {selectedBug.title}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  {selectedBug.environment} | {formatDate(selectedBug.createdAt)}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4 mt-2">
                <div className="flex gap-2 flex-wrap">
                  <Badge className={getSeverityColor(selectedBug.triageResult?.severity)}>{selectedBug.triageResult?.severity ?? 'Unknown'}</Badge>
                  <Badge className={getPriorityColor(selectedBug.triageResult?.priority)}>{selectedBug.triageResult?.priority ?? 'Unknown'}</Badge>
                  <Badge className={getStatusColor(selectedBug.status)}>{selectedBug.status}</Badge>
                </div>
                <Separator />
                <div>
                  <h4 className="text-sm font-semibold mb-1">Description</h4>
                  <p className="text-sm text-muted-foreground">{selectedBug.description}</p>
                </div>
                {selectedBug.stackTrace && (
                  <div>
                    <h4 className="text-sm font-semibold mb-1">Stack Trace</h4>
                    <pre className="text-xs font-mono bg-secondary/50 p-3 rounded-lg overflow-x-auto whitespace-pre-wrap">{selectedBug.stackTrace}</pre>
                  </div>
                )}
                <div>
                  <h4 className="text-sm font-semibold mb-1">Root Cause Summary</h4>
                  <div className="text-sm text-foreground">{renderMarkdown(selectedBug.triageResult?.root_cause_summary ?? 'N/A')}</div>
                </div>
                <div>
                  <h4 className="text-sm font-semibold mb-1">Probable Root Cause</h4>
                  <div className="text-sm text-foreground">{renderMarkdown(selectedBug.triageResult?.probable_root_cause ?? 'N/A')}</div>
                </div>
                <div>
                  <h4 className="text-sm font-semibold mb-1">Recommended Fix</h4>
                  <div className="text-sm text-foreground">{renderMarkdown(selectedBug.triageResult?.recommended_fix ?? 'N/A')}</div>
                </div>
                <div>
                  <h4 className="text-sm font-semibold mb-1">Risk Assessment</h4>
                  <div className="text-sm text-foreground">{renderMarkdown(selectedBug.triageResult?.risk_assessment ?? 'N/A')}</div>
                </div>
                <div>
                  <h4 className="text-sm font-semibold mb-1">Affected Components</h4>
                  <p className="text-sm text-muted-foreground">{selectedBug.triageResult?.affected_components ?? 'Not specified'}</p>
                </div>
                <div>
                  <h4 className="text-sm font-semibold mb-1">Similar Issues</h4>
                  <div className="text-sm text-foreground">{renderMarkdown(selectedBug.triageResult?.similar_issues ?? 'None found')}</div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <h4 className="text-sm font-semibold mb-1">Severity Reasoning</h4>
                    <p className="text-xs text-muted-foreground">{selectedBug.triageResult?.severity_reasoning ?? '-'}</p>
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold mb-1">Priority Reasoning</h4>
                    <p className="text-xs text-muted-foreground">{selectedBug.triageResult?.priority_reasoning ?? '-'}</p>
                  </div>
                </div>
              </div>
              <DialogFooter className="mt-4">
                <Button variant="outline" size="sm" onClick={() => { onSelectBug(selectedBug); setSelectedBug(null) }}>
                  <Eye className="h-3 w-3 mr-1" /> View in Triage Review
                </Button>
                <DialogClose asChild>
                  <Button variant="ghost" size="sm">Close</Button>
                </DialogClose>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ===== ROUTING RULES SCREEN =====
function RoutingRulesScreen({
  rules,
  setRules,
  sampleMode,
}: {
  rules: RoutingRule[]
  setRules: React.Dispatch<React.SetStateAction<RoutingRule[]>>
  sampleMode: boolean
}) {
  const displayRules = sampleMode && rules.length === 0 ? SAMPLE_RULES : rules
  const [showAdd, setShowAdd] = useState(false)
  const [editingRule, setEditingRule] = useState<RoutingRule | null>(null)
  const [ruleForm, setRuleForm] = useState<Omit<RoutingRule, 'id'>>({
    field: 'severity', operator: 'equals', value: '', targetChannel: '', targetMembers: ''
  })

  const handleSaveRule = () => {
    if (!ruleForm.value.trim() || !ruleForm.targetChannel.trim()) return
    if (editingRule) {
      setRules(prev => prev.map(r => r.id === editingRule.id ? { ...ruleForm, id: editingRule.id } : r))
      setEditingRule(null)
    } else {
      setRules(prev => [...prev, { ...ruleForm, id: generateId() }])
    }
    setShowAdd(false)
    setRuleForm({ field: 'severity', operator: 'equals', value: '', targetChannel: '', targetMembers: '' })
  }

  const handleEditRule = (rule: RoutingRule) => {
    setEditingRule(rule)
    setRuleForm({ field: rule.field, operator: rule.operator, value: rule.value, targetChannel: rule.targetChannel, targetMembers: rule.targetMembers })
    setShowAdd(true)
  }

  const handleDeleteRule = (id: string) => {
    setRules(prev => prev.filter(r => r.id !== id))
  }

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold tracking-tight flex items-center gap-2">
          <Settings className="h-5 w-5 text-primary" />
          Routing Rules
        </h2>
        <Button size="sm" onClick={() => { setShowAdd(true); setEditingRule(null); setRuleForm({ field: 'severity', operator: 'equals', value: '', targetChannel: '', targetMembers: '' }) }} className="bg-primary text-primary-foreground">
          <Plus className="h-3 w-3 mr-1" /> Add Rule
        </Button>
      </div>

      <p className="text-xs text-muted-foreground">Define routing rules to automatically suggest Slack channels and team members based on bug classification. Rules are checked in order -- the first match wins.</p>

      {/* Add/Edit form */}
      {showAdd && (
        <Card className="bg-card border-primary/30 shadow-lg">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">{editingRule ? 'Edit Rule' : 'New Routing Rule'}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Field</Label>
                <Select value={ruleForm.field} onValueChange={(val) => setRuleForm(prev => ({ ...prev, field: val }))}>
                  <SelectTrigger className="bg-input border-border h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="severity">Severity</SelectItem>
                    <SelectItem value="priority">Priority</SelectItem>
                    <SelectItem value="environment">Environment</SelectItem>
                    <SelectItem value="component">Component / Tag</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Operator</Label>
                <Select value={ruleForm.operator} onValueChange={(val) => setRuleForm(prev => ({ ...prev, operator: val }))}>
                  <SelectTrigger className="bg-input border-border h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="equals">Equals</SelectItem>
                    <SelectItem value="contains">Contains</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Value</Label>
                <Input placeholder="e.g. Critical" value={ruleForm.value} onChange={(e) => setRuleForm(prev => ({ ...prev, value: e.target.value }))} className="bg-input border-border h-8 text-xs" />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Target Channel</Label>
                <Input placeholder="#channel-name" value={ruleForm.targetChannel} onChange={(e) => setRuleForm(prev => ({ ...prev, targetChannel: e.target.value }))} className="bg-input border-border h-8 text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Target Members</Label>
                <Input placeholder="john, jane (comma-separated)" value={ruleForm.targetMembers} onChange={(e) => setRuleForm(prev => ({ ...prev, targetMembers: e.target.value }))} className="bg-input border-border h-8 text-xs" />
              </div>
            </div>
          </CardContent>
          <CardFooter className="gap-2">
            <Button size="sm" onClick={handleSaveRule} disabled={!ruleForm.value.trim() || !ruleForm.targetChannel.trim()} className="bg-primary text-primary-foreground">
              <Check className="h-3 w-3 mr-1" /> {editingRule ? 'Update Rule' : 'Save Rule'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setShowAdd(false); setEditingRule(null) }}>Cancel</Button>
          </CardFooter>
        </Card>
      )}

      {/* Rules list */}
      {displayRules.length === 0 ? (
        <Card className="bg-card border-border">
          <CardContent className="py-12 text-center">
            <Settings className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
            <h3 className="font-semibold text-sm mb-1">No Routing Rules</h3>
            <p className="text-xs text-muted-foreground">Add routing rules to automatically suggest notification channels based on bug classification.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {displayRules.map((rule, idx) => (
            <Card key={rule.id} className="bg-card border-border">
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="outline" className="text-xs font-mono">#{idx + 1}</Badge>
                    <span className="text-xs text-muted-foreground">IF</span>
                    <Badge className="bg-secondary text-secondary-foreground text-xs">{rule.field}</Badge>
                    <span className="text-xs text-muted-foreground">{rule.operator}</span>
                    <Badge className="bg-primary/20 text-primary text-xs">{rule.value}</Badge>
                    <ChevronRight className="h-3 w-3 text-muted-foreground" />
                    <span className="text-xs text-muted-foreground">THEN notify</span>
                    <Badge variant="outline" className="text-xs">{rule.targetChannel}</Badge>
                    {rule.targetMembers && <span className="text-xs text-muted-foreground">+ {rule.targetMembers}</span>}
                  </div>
                  <div className="flex items-center gap-1 ml-2 flex-shrink-0">
                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => handleEditRule(rule)}>
                      <Edit className="h-3 w-3" />
                    </Button>
                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive hover:text-destructive" onClick={() => handleDeleteRule(rule.id)}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

// ===== KNOWLEDGE BASE SCREEN =====
function KnowledgeBaseScreen() {
  const { documents, loading, error, fetchDocuments, uploadDocument, removeDocuments } = useRAGKnowledgeBase()
  const [uploadStatus, setUploadStatus] = useState<string | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const hasFetched = useRef(false)

  useEffect(() => {
    if (!hasFetched.current) {
      hasFetched.current = true
      fetchDocuments(RAG_ID)
    }
  }, [fetchDocuments])

  const handleFileUpload = async (file: File) => {
    setUploadStatus(null)
    const result = await uploadDocument(RAG_ID, file)
    if (result.success) {
      setUploadStatus(`Successfully uploaded "${file.name}"`)
    } else {
      setUploadStatus(`Failed to upload: ${result.error ?? 'Unknown error'}`)
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragActive(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFileUpload(file)
  }

  const handleDelete = async (fileName: string) => {
    await removeDocuments(RAG_ID, [fileName])
  }

  const docsList = Array.isArray(documents) ? documents : []

  return (
    <div className="p-6 space-y-4">
      <h2 className="text-lg font-bold tracking-tight flex items-center gap-2">
        <BookOpen className="h-5 w-5 text-primary" />
        Knowledge Base
      </h2>
      <p className="text-xs text-muted-foreground">Upload historical bug reports and documentation to improve triage accuracy. Supported formats: PDF, DOCX, TXT.</p>

      {/* Upload area */}
      <Card className={`bg-card border-2 border-dashed transition-colors ${dragActive ? 'border-primary bg-primary/5' : 'border-border'}`}>
        <CardContent className="py-10 text-center" onDragOver={(e) => { e.preventDefault(); setDragActive(true) }} onDragLeave={() => setDragActive(false)} onDrop={handleDrop}>
          <Upload className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
          <p className="text-sm font-medium mb-1">Drag and drop files here</p>
          <p className="text-xs text-muted-foreground mb-3">or click below to browse</p>
          <input ref={fileInputRef} type="file" accept=".pdf,.docx,.txt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFileUpload(f) }} />
          <Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()} disabled={loading}>
            {loading ? <><Loader2 className="mr-2 h-3 w-3 animate-spin" /> Uploading...</> : <><Upload className="mr-2 h-3 w-3" /> Browse Files</>}
          </Button>
        </CardContent>
      </Card>

      {uploadStatus && (
        <div className={`flex items-center gap-2 p-3 rounded-lg text-xs ${uploadStatus.includes('Successfully') ? 'bg-green-900/30 border border-green-700/50 text-green-400' : 'bg-destructive/10 border border-destructive/30 text-destructive'}`}>
          {uploadStatus.includes('Successfully') ? <Check className="h-3 w-3 flex-shrink-0" /> : <AlertCircle className="h-3 w-3 flex-shrink-0" />}
          <span>{uploadStatus}</span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive">
          <AlertCircle className="h-3 w-3 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Documents list */}
      <Card className="bg-card border-border">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm">Uploaded Documents</CardTitle>
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => fetchDocuments(RAG_ID)}>
              <RefreshCw className="h-3 w-3 mr-1" /> Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loading && !documents ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full bg-muted" />
              <Skeleton className="h-10 w-full bg-muted" />
            </div>
          ) : docsList.length === 0 ? (
            <div className="text-center py-6">
              <FileText className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
              <p className="text-xs text-muted-foreground">No documents uploaded yet. Upload historical bug reports to improve triage.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {docsList.map((doc, idx) => (
                <div key={doc.fileName + String(idx)} className="flex items-center justify-between p-3 rounded-lg bg-secondary/30 border border-border">
                  <div className="flex items-center gap-3 min-w-0">
                    <FileText className="h-4 w-4 text-primary flex-shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{doc.fileName}</p>
                      <p className="text-xs text-muted-foreground">
                        {doc.fileType?.toUpperCase() ?? 'File'}
                        {doc.status ? ` | ${doc.status}` : ''}
                        {doc.uploadedAt ? ` | ${formatDate(doc.uploadedAt)}` : ''}
                      </p>
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive hover:text-destructive flex-shrink-0" onClick={() => handleDelete(doc.fileName)}>
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ===== AGENT INFO PANEL =====
function AgentInfoPanel({ activeAgentId }: { activeAgentId: string | null }) {
  const agents = [
    { id: MANAGER_AGENT_ID, name: 'Bug Triage Coordinator', purpose: 'Orchestrates classification + root cause', type: 'Manager' },
    { id: '699960ef746ef9435cac7f37', name: 'Bug Classifier', purpose: 'Classifies severity and priority', type: 'Sub-agent' },
    { id: '699960ef33bee1a8dbeac31b', name: 'Root Cause Analyst', purpose: 'Analyzes probable root cause', type: 'Sub-agent' },
    { id: SLACK_NOTIFIER_AGENT_ID, name: 'Slack Notifier', purpose: 'Sends Slack notifications', type: 'Independent' },
  ]

  return (
    <div className="p-3 space-y-1.5">
      <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-2">Agent Status</p>
      {agents.map(a => (
        <div key={a.id} className={`flex items-center gap-2 p-2 rounded-lg text-xs transition-colors ${activeAgentId === a.id ? 'bg-primary/10 border border-primary/30' : ''}`}>
          <div className={`h-1.5 w-1.5 rounded-full flex-shrink-0 ${activeAgentId === a.id ? 'bg-green-400 animate-pulse' : 'bg-muted-foreground/40'}`} />
          <div className="min-w-0 flex-1">
            <p className="font-medium truncate text-[11px]">{a.name}</p>
            <p className="text-muted-foreground truncate text-[10px]">{a.purpose}</p>
          </div>
          <Badge variant="outline" className="text-[9px] px-1 py-0 h-4 flex-shrink-0">{a.type}</Badge>
        </div>
      ))}
    </div>
  )
}

// ===== MAIN PAGE =====
export default function Page() {
  const [activeScreen, setActiveScreen] = useState<'submit' | 'review' | 'dashboard' | 'rules' | 'kb'>('submit')
  const [sampleMode, setSampleMode] = useState(false)

  // Bug form
  const [formData, setFormData] = useState<BugFormData>({
    title: '', description: '', stackTrace: '', environment: 'Production', reproSteps: '', relatedCommits: ''
  })

  // Triage state
  const [triageLoading, setTriageLoading] = useState(false)
  const [triageError, setTriageError] = useState<string | null>(null)
  const [currentBug, setCurrentBug] = useState<TriagedBug | null>(null)

  // All bugs
  const [bugs, setBugs] = useState<TriagedBug[]>([])

  // Routing rules
  const [rules, setRules] = useState<RoutingRule[]>([])

  // Slack notification
  const [notifyLoading, setNotifyLoading] = useState(false)
  const [notifyStatus, setNotifyStatus] = useState<string | null>(null)
  const [slackResult, setSlackResult] = useState<SlackResult | null>(null)

  // Agent tracking
  const [activeAgentId, setActiveAgentId] = useState<string | null>(null)

  // Load from localStorage on mount
  useEffect(() => {
    setBugs(loadBugs())
    setRules(loadRules())
  }, [])

  // Persist bugs
  useEffect(() => {
    saveBugs(bugs)
  }, [bugs])

  // Persist rules
  useEffect(() => {
    saveRules(rules)
  }, [rules])

  // Handle triage submission
  const handleTriageSubmit = useCallback(async () => {
    if (!formData.title.trim() || !formData.description.trim()) return

    setTriageLoading(true)
    setTriageError(null)
    setActiveAgentId(MANAGER_AGENT_ID)

    const message = `Bug Title: ${formData.title}
Description: ${formData.description}
Environment: ${formData.environment}
${formData.stackTrace ? `Stack Trace:\n${formData.stackTrace}` : ''}
${formData.reproSteps ? `Reproduction Steps:\n${formData.reproSteps}` : ''}
${formData.relatedCommits ? `Related Commits: ${formData.relatedCommits}` : ''}`

    try {
      const result = await callAIAgent(message, MANAGER_AGENT_ID)
      setActiveAgentId(null)

      if (result.success && result.response?.status === 'success') {
        let data = result.response.result
        if (typeof data === 'string') {
          data = parseLLMJson(data)
        }

        const triageResult: TriageResult = {
          severity: data?.severity ?? undefined,
          priority: data?.priority ?? undefined,
          severity_reasoning: data?.severity_reasoning ?? undefined,
          priority_reasoning: data?.priority_reasoning ?? undefined,
          root_cause_summary: data?.root_cause_summary ?? undefined,
          probable_root_cause: data?.probable_root_cause ?? undefined,
          recommended_fix: data?.recommended_fix ?? undefined,
          risk_assessment: data?.risk_assessment ?? undefined,
          affected_components: data?.affected_components ?? undefined,
          suggested_slack_channel: data?.suggested_slack_channel ?? undefined,
          suggested_team_members: data?.suggested_team_members ?? undefined,
          similar_issues: data?.similar_issues ?? undefined,
        }

        const newBug: TriagedBug = {
          id: generateId(),
          title: formData.title,
          description: formData.description,
          stackTrace: formData.stackTrace,
          environment: formData.environment,
          reproSteps: formData.reproSteps,
          relatedCommits: formData.relatedCommits,
          triageResult,
          status: 'Open',
          createdAt: new Date().toISOString(),
        }

        setCurrentBug(newBug)
        setBugs(prev => [newBug, ...prev])
        setActiveScreen('review')
        setNotifyStatus(null)
        setSlackResult(null)

        // Reset form
        setFormData({ title: '', description: '', stackTrace: '', environment: 'Production', reproSteps: '', relatedCommits: '' })
      } else {
        setTriageError(result.response?.message ?? 'Triage analysis failed. Please try again.')
      }
    } catch {
      setTriageError('Network error. Please check your connection and try again.')
    } finally {
      setTriageLoading(false)
      setActiveAgentId(null)
    }
  }, [formData])

  // Handle Slack notification
  const handleNotify = useCallback(async (channel: string, members: string, bugTitle: string, triage: TriageResult) => {
    setNotifyLoading(true)
    setNotifyStatus(null)
    setSlackResult(null)
    setActiveAgentId(SLACK_NOTIFIER_AGENT_ID)

    const message = `Send a bug notification to Slack channel "${channel}"${members ? ` and notify members: ${members}` : ''}.

Bug Report:
- Title: ${bugTitle}
- Severity: ${triage?.severity ?? 'Unknown'}
- Priority: ${triage?.priority ?? 'Unknown'}
- Root Cause: ${triage?.root_cause_summary ?? 'Not determined'}
- Recommended Fix: ${triage?.recommended_fix ?? 'No recommendation'}
- Risk Assessment: ${triage?.risk_assessment ?? 'Not assessed'}
- Affected Components: ${triage?.affected_components ?? 'Not specified'}`

    try {
      const result = await callAIAgent(message, SLACK_NOTIFIER_AGENT_ID)
      setActiveAgentId(null)

      if (result.success && result.response?.status === 'success') {
        let data = result.response.result
        if (typeof data === 'string') {
          data = parseLLMJson(data)
        }

        const sr: SlackResult = {
          notification_status: data?.notification_status ?? undefined,
          channel_notified: data?.channel_notified ?? undefined,
          members_notified: data?.members_notified ?? undefined,
          message_preview: data?.message_preview ?? undefined,
          error_details: data?.error_details ?? undefined,
        }

        setSlackResult(sr)

        const status = (sr.notification_status ?? '').toLowerCase()
        if (status.includes('sent') || status.includes('success')) {
          setNotifyStatus(`Notification sent successfully to ${sr.channel_notified ?? channel}`)
          if (currentBug) {
            const updatedBug = { ...currentBug, status: 'Notified' as const, slackChannel: sr.channel_notified ?? channel }
            setCurrentBug(updatedBug)
            setBugs(prev => prev.map(b => b.id === currentBug.id ? updatedBug : b))
          }
        } else if (status.includes('fail') || status.includes('error')) {
          setNotifyStatus(`Notification failed: ${sr.error_details ?? 'Unknown error'}`)
        } else {
          setNotifyStatus(`Notification status: ${sr.notification_status ?? 'Unknown'}`)
        }
      } else {
        setNotifyStatus(result.response?.message ?? 'Failed to send notification. Please try again.')
      }
    } catch {
      setNotifyStatus('Network error sending notification.')
    } finally {
      setNotifyLoading(false)
      setActiveAgentId(null)
    }
  }, [currentBug])

  // Update bug (classification edit)
  const handleUpdateBug = (updatedBug: TriagedBug) => {
    setCurrentBug(updatedBug)
    setBugs(prev => prev.map(b => b.id === updatedBug.id ? updatedBug : b))
  }

  // Navigate to review from dashboard
  const handleSelectBugForReview = (bug: TriagedBug) => {
    setCurrentBug(bug)
    setNotifyStatus(null)
    setSlackResult(null)
    setActiveScreen('review')
  }

  const navItems = [
    { key: 'submit' as const, label: 'Bug Submission', icon: <Bug className="h-4 w-4" /> },
    { key: 'review' as const, label: 'Triage Review', icon: <Eye className="h-4 w-4" /> },
    { key: 'dashboard' as const, label: 'Triage Dashboard', icon: <LayoutDashboard className="h-4 w-4" /> },
    { key: 'rules' as const, label: 'Routing Rules', icon: <Settings className="h-4 w-4" /> },
    { key: 'kb' as const, label: 'Knowledge Base', icon: <BookOpen className="h-4 w-4" /> },
  ]

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-background text-foreground flex">
        {/* Sidebar */}
        <aside className="w-[240px] min-w-[240px] bg-card border-r border-border flex flex-col min-h-screen">
          {/* Logo */}
          <div className="p-4 border-b border-border">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-primary/10">
                <Bug className="h-5 w-5 text-primary" />
              </div>
              <h1 className="text-lg font-bold tracking-tight">BugFlow</h1>
            </div>
            <p className="text-[10px] text-muted-foreground mt-1">AI-Powered Bug Triage</p>
          </div>

          {/* Navigation */}
          <nav className="flex-1 p-3 space-y-1">
            {navItems.map(item => (
              <button key={item.key} onClick={() => setActiveScreen(item.key)} className={`flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${activeScreen === item.key ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'}`}>
                {item.icon}
                {item.label}
              </button>
            ))}
          </nav>

          {/* Sample data toggle */}
          <div className="p-3 border-t border-border">
            <div className="flex items-center justify-between px-2">
              <Label htmlFor="sample-toggle" className="text-xs text-muted-foreground cursor-pointer">Sample Data</Label>
              <Switch id="sample-toggle" checked={sampleMode} onCheckedChange={setSampleMode} />
            </div>
          </div>

          {/* Agent info */}
          <div className="border-t border-border">
            <AgentInfoPanel activeAgentId={activeAgentId} />
          </div>
        </aside>

        {/* Main content */}
        <main className="flex-1 min-h-screen overflow-y-auto">
          {activeScreen === 'submit' ? (
            <BugSubmissionScreen formData={formData} setFormData={setFormData} onSubmit={handleTriageSubmit} loading={triageLoading} error={triageError} sampleMode={sampleMode} />
          ) : activeScreen === 'review' ? (
            <TriageReviewScreen bug={sampleMode && !currentBug ? SAMPLE_BUGS[0] : currentBug} onNotify={handleNotify} notifyLoading={notifyLoading} notifyStatus={notifyStatus} slackResult={slackResult} onUpdateBug={handleUpdateBug} rules={rules} />
          ) : activeScreen === 'dashboard' ? (
            <TriageDashboardScreen bugs={bugs} sampleMode={sampleMode} onSelectBug={handleSelectBugForReview} />
          ) : activeScreen === 'rules' ? (
            <RoutingRulesScreen rules={rules} setRules={setRules} sampleMode={sampleMode} />
          ) : activeScreen === 'kb' ? (
            <KnowledgeBaseScreen />
          ) : null}
        </main>
      </div>
    </ErrorBoundary>
  )
}
