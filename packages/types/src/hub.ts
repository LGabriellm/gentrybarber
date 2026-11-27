export interface HubServiceDefinition {
  readonly key: string;
  readonly name: string;
  readonly shortName: string;
  readonly tagline: string;
  readonly description: string;
  readonly status: 'ACTIVE' | 'PLANNED';
  readonly entityLabelPlural: string;
  readonly entityLabelSingular: string;
}

export const hubServices = [
  {
    key: 'gentrybarber',
    name: 'GentryBarber',
    shortName: 'Barbearias',
    tagline: 'Agenda, catálogo, WhatsApp e presença digital para barbearias',
    description: 'Operação completa de barbearias: agendamento online, equipe, horários, clientes, financeiro, automação de WhatsApp e site próprio.',
    status: 'ACTIVE',
    entityLabelPlural: 'Barbearias',
    entityLabelSingular: 'Barbearia',
  },
] as const satisfies readonly HubServiceDefinition[];

export type HubServiceKey = typeof hubServices[number]['key'];

export const defaultHubServiceKey: HubServiceKey = 'gentrybarber';

export function getHubService(key: string): HubServiceDefinition | undefined {
  return hubServices.find(service => service.key === key);
}
