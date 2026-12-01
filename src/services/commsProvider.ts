import type { RescueTeamState } from '../engine/missionEngine';

export interface CommsMessage {
  id: string;
  teamId: string; // or 'BROADCAST'
  sender: 'command' | 'team' | 'system';
  senderLabel: string;
  text: string;
  timestampIso: string;
  simulated: true;
}

export interface SimulatedCallSession {
  teamId: string;
  callsign: string;
  commander: string;
  phone: string;
  startedAtIso: string;
  durationSec: number;
  state: 'ringing' | 'connected' | 'ended';
}

export interface CommsProvider {
  readonly providerName: string;
  readonly isSimulated: boolean;
  sendMessage(team: RescueTeamState, text: string): { outgoing: CommsMessage; reply: CommsMessage };
  broadcastMessage(teams: RescueTeamState[], text: string): { outgoing: CommsMessage; replies: CommsMessage[] };
  requestStatusUpdate(team: RescueTeamState): CommsMessage;
  startCall(team: RescueTeamState): SimulatedCallSession;
}

export const QUICK_MESSAGE_TEMPLATES: string[] = [
  'Proceed to Zone 2',
  'Return to base',
  'Confirm rooftop survivors & hoisting clearance',
  'Report fuel/battery endurance',
];

function nowIsoUtc(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export class SimulatedProvider implements CommsProvider {
  public readonly providerName = 'SimulatedProvider (Offline Demo Comms)';
  public readonly isSimulated = true;
  private seq = 1;

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }

  public sendMessage(team: RescueTeamState, text: string): { outgoing: CommsMessage; reply: CommsMessage } {
    const cleanText = text.trim();
    const ts = nowIsoUtc();
    const outgoing: CommsMessage = {
      id: this.nextId('msg'),
      teamId: team.teamId,
      sender: 'command',
      senderLabel: 'EOC Command',
      text: cleanText,
      timestampIso: ts,
      simulated: true,
    };

    const lower = cleanText.toLowerCase();
    let replyBody = `Copy EOC. ${team.callsign} (${team.status}) at ${team.currentCoords[1].toFixed(4)}°N, ${team.currentCoords[0].toFixed(4)}°E. Signal ${team.signalPct}%, battery ${team.batteryPct}%.`;

    if (lower.includes('return to base')) {
      replyBody = `Roger EOC, ${team.callsign} breaking off station and returning to ${team.baseName}.`;
    } else if (lower.includes('zone')) {
      const zoneMatch = cleanText.match(/zone\s*\d+/i);
      const zoneLabel = zoneMatch ? zoneMatch[0] : team.targetZone || 'assigned zone';
      replyBody = `Wilco EOC. ${team.callsign} routing to ${zoneLabel} (${team.unitType === 'helicopter' ? 'airlift vector' : 'water/road corridor'}). ETA ${team.etaMin ?? 4.5} min.`;
    } else if (lower.includes('endurance') || lower.includes('battery') || lower.includes('fuel')) {
      replyBody = `${team.callsign} telemetry: battery ${team.batteryPct}%, endurance ${team.enduranceMin} min remaining, payload ${team.payloadKg} kg nominal.`;
    }

    const reply: CommsMessage = {
      id: this.nextId('rep'),
      teamId: team.teamId,
      sender: 'team',
      senderLabel: `${team.callsign} (${team.commander})`,
      text: replyBody,
      timestampIso: ts,
      simulated: true,
    };

    return { outgoing, reply };
  }

  public broadcastMessage(teams: RescueTeamState[], text: string): { outgoing: CommsMessage; replies: CommsMessage[] } {
    const cleanText = text.trim();
    const ts = nowIsoUtc();
    const outgoing: CommsMessage = {
      id: this.nextId('bcast'),
      teamId: 'BROADCAST',
      sender: 'command',
      senderLabel: 'EOC All-Hands Broadcast',
      text: cleanText,
      timestampIso: ts,
      simulated: true,
    };

    const replies: CommsMessage[] = teams.slice(0, 4).map((t) => ({
      id: this.nextId('brep'),
      teamId: t.teamId,
      sender: 'team',
      senderLabel: `${t.callsign}`,
      text: `Acknowledged all-call by ${t.callsign} (${t.status}${t.targetZone ? ` · ${t.targetZone}` : ''}).`,
      timestampIso: ts,
      simulated: true,
    }));

    return { outgoing, replies };
  }

  public requestStatusUpdate(team: RescueTeamState): CommsMessage {
    return {
      id: this.nextId('upd'),
      teamId: team.teamId,
      sender: 'team',
      senderLabel: `${team.callsign} Telemetry Ping`,
      text: `Status: ${team.status}${team.targetZone ? ` -> ${team.targetZone}` : ''}. Pos ${team.currentCoords[1].toFixed(4)}°N, ${team.currentCoords[0].toFixed(4)}°E · Hdg ${team.headingDeg}° · ETA ${team.etaMin !== null ? `${team.etaMin} min` : 'On base'} · Sig ${team.signalPct}% · Bat ${team.batteryPct}%.`,
      timestampIso: nowIsoUtc(),
      simulated: true,
    };
  }

  public startCall(team: RescueTeamState): SimulatedCallSession {
    return {
      teamId: team.teamId,
      callsign: team.callsign,
      commander: team.commander,
      phone: team.phone,
      startedAtIso: nowIsoUtc(),
      durationSec: 0,
      state: 'connected',
    };
  }
}

export function buildSeededMessages(teams: RescueTeamState[]): Record<string, CommsMessage[]> {
  const threads: Record<string, CommsMessage[]> = {};
  teams.forEach((team, idx) => {
    threads[team.teamId] = [
      {
        id: `seed-${idx}-1`,
        teamId: team.teamId,
        sender: 'system',
        senderLabel: 'RescueLink Channel',
        text: `${team.callsign} (${team.commander}) registered on offline simulated net (${team.phone}).`,
        timestampIso: '2026-11-30T08:12:00Z',
        simulated: true,
      },
      {
        id: `seed-${idx}-2`,
        teamId: team.teamId,
        sender: 'team',
        senderLabel: `${team.callsign}`,
        text: team.assignmentReason,
        timestampIso: '2026-11-30T08:14:25Z',
        simulated: true,
      },
    ];
  });
  return threads;
}
