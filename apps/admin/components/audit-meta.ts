export interface AuditMeta {
  label: string;
  tone: 'emerald' | 'amber' | 'rose' | 'cyan' | 'slate';
}

const exactMeta: Record<string, AuditMeta> = {
  'admin.tenant_created': { label: 'Barbearia cadastrada', tone: 'emerald' },
  'admin.tenant_updated': { label: 'Configurações da barbearia atualizadas', tone: 'cyan' },
  'admin.tenant_kill_switch_activated': { label: 'Kill Switch acionado (acesso suspenso)', tone: 'rose' },
  'admin.tenant_status_changed': { label: 'Status do ambiente alterado', tone: 'amber' },
  'admin.tenant_feature_override_set': { label: 'Override de módulo aplicado', tone: 'amber' },
  'admin.tenant_feature_override_removed': { label: 'Override de módulo removido', tone: 'slate' },
  'admin.domain_added': { label: 'Domínio customizado vinculado', tone: 'cyan' },
  'admin.domain_updated': { label: 'Status de domínio atualizado', tone: 'emerald' },
  'admin.domain_removed': { label: 'Domínio removido', tone: 'rose' },
  'admin.sdk_key_created': { label: 'Chave SDK GentryHub emitida', tone: 'emerald' },
  'admin.sdk_key_revoked': { label: 'Chave SDK revogada', tone: 'rose' },
  'admin.plan_created': { label: 'Plano comercial criado', tone: 'emerald' },
  'admin.plan_updated': { label: 'Plano comercial atualizado', tone: 'cyan' },
  'admin.plan_features_updated': { label: 'Matriz de recursos do plano alterada', tone: 'cyan' },
  'admin.plan_deleted': { label: 'Plano comercial removido', tone: 'rose' },
  'admin.user_created': { label: 'Conta de usuário criada', tone: 'emerald' },
  'admin.user_updated': { label: 'Conta de usuário atualizada', tone: 'cyan' },
  'admin.user_password_set': { label: 'Senha redefinida pelo admin', tone: 'amber' },
  'admin.user_sessions_revoked': { label: 'Sessões do usuário encerradas', tone: 'rose' },
  'admin.user_password_reset_requested': { label: 'Link de redefinição enviado', tone: 'amber' },
  'admin.membership_upserted': { label: 'Acesso de membro atualizado', tone: 'cyan' },
  'admin.membership_removed': { label: 'Acesso de membro removido', tone: 'rose' },
  'site.approve': { label: 'Versão do site aprovada', tone: 'cyan' },
  'site.publish': { label: 'Site publicado em produção', tone: 'emerald' },
  'site.published': { label: 'Site publicado em produção', tone: 'emerald' },
  'site.draft_saved': { label: 'Rascunho de site salvo', tone: 'cyan' },
  'site.rollback': { label: 'Site revertido para versão anterior', tone: 'amber' },
  'site.rolled_back': { label: 'Site revertido para versão anterior', tone: 'amber' },
  'infra.vercel_redeploy': { label: 'Redeploy acionado na Vercel', tone: 'amber' },
  'infra.vercel_domain_synced': { label: 'Domínio sincronizado com Vercel', tone: 'cyan' },
  'infra.vps_container_restarted': { label: 'Container VPS reiniciado', tone: 'rose' },
  'infra.vps_backup_triggered': { label: 'Backup PostgreSQL acionado na VPS', tone: 'amber' },
  'infra.vps_logs_viewed': { label: 'Logs de container consultados', tone: 'slate' },
};

export function getAuditActionMeta(action: string): AuditMeta {
  if (exactMeta[action]) return exactMeta[action];
  if (action.includes('delete') || action.includes('revoke') || action.includes('suspend') || action.includes('kill')) {
    return { label: action, tone: 'rose' };
  }
  if (action.includes('create') || action.includes('publish')) {
    return { label: action, tone: 'emerald' };
  }
  if (action.includes('override') || action.includes('status')) {
    return { label: action, tone: 'amber' };
  }
  return { label: action, tone: 'slate' };
}

export function formatDateTimeBr(value: string): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: 'America/Sao_Paulo',
    }).format(new Date(value));
  } catch {
    return value;
  }
}
