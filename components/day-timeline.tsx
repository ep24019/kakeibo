import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Card } from '@/components/ui';
import { categoryColors, colors } from '@/constants/theme';
import { pad } from '@/lib/date';
import type { Event } from '@/types/models';

const minuteHeight = 0.96;
const minCardHeight = 48;
const axisWidth = 49;

type TimedEvent = { event: Event; start: number; end: number | null };
type PlacedEvent = TimedEvent & { lane: number };

function toMinutes(time: string | null) {
  if (!time || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
}

function displayHour(minutes: number) {
  return `${pad(Math.floor(minutes / 60))}:00`;
}

// Place cards that would overlap (including their minimum touch height) in separate lanes.
function placeEvents(events: TimedEvent[]) {
  const laneEnds: number[] = [];
  const placed: PlacedEvent[] = [];
  for (const entry of events) {
    let lane = laneEnds.findIndex((end) => end <= entry.start);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = Math.max(entry.start + (minCardHeight + 4) / minuteHeight, entry.end ?? entry.start);
    placed.push({ ...entry, lane });
  }
  return { placed, lanes: laneEnds.length };
}

function TimelineViewport({ lanes, children }: { lanes: number; children: ReactNode }) {
  // A disabled ScrollView blocks its parent's touch scrolling on web.
  if (lanes <= 2) return <View>{children}</View>;

  return (
    <>
      <Text style={styles.hint}>重なった予定は横にスクロールして確認できます</Text>
      <ScrollView horizontal contentContainerStyle={styles.scrollContent}>
        {children}
      </ScrollView>
    </>
  );
}

export function DayTimeline({ events, onOpen }: { events: Event[]; onOpen: (event: Event) => void }) {
  const untimed: Event[] = [];
  const timed: TimedEvent[] = [];
  for (const event of events) {
    const start = toMinutes(event.startTime);
    if (event.isAllDay || start === null) {
      untimed.push(event);
      continue;
    }
    const end = event.endTime === '24:00' ? 1440 : toMinutes(event.endTime);
    timed.push({ event, start, end: end !== null && end > start ? end : null });
  }
  timed.sort((a, b) => a.start - b.start || a.event.id - b.event.id);
  const { placed, lanes } = placeEvents(timed);
  const startOfGrid = timed.length ? Math.min(8 * 60, Math.floor(timed[0].start / 60) * 60) : 8 * 60;
  const lastMinute = timed.reduce((latest, entry) => Math.max(latest, entry.end ?? entry.start, entry.start + (minCardHeight + 4) / minuteHeight), 20 * 60);
  const endOfGrid = Math.min(1440, Math.ceil(lastMinute / 60) * 60);
  const gridHeight = (Math.max(endOfGrid, lastMinute) - startOfGrid) * minuteHeight + 22;
  const hours = Array.from({ length: (endOfGrid - startOfGrid) / 60 + 1 }, (_, i) => startOfGrid + i * 60);

  return (
    <Card style={styles.card}>
      {untimed.map((event) => {
        const label = event.isAllDay ? '終日' : '時間未定';
        return (
          <Pressable accessibilityRole="button" accessibilityLabel={`${label} ${event.title}`} key={event.id}
            style={styles.untimed} onPress={() => onOpen(event)}>
            <Text style={styles.untimedLabel}>{label}</Text>
            <Text style={styles.title}>{event.title}</Text>
          </Pressable>
        );
      })}
      {lanes > 0 ? (
        <TimelineViewport lanes={lanes}>
          <View style={[styles.grid, { minWidth: axisWidth + lanes * (lanes > 2 ? 104 : 90), height: gridHeight }]}>
            {hours.map((hour) => (
              <View key={hour} pointerEvents="none" style={[styles.hour, { top: (hour - startOfGrid) * minuteHeight }]}>
                <Text style={styles.hourLabel}>{displayHour(hour)}</Text>
                <View style={styles.line} />
              </View>
            ))}
            <View style={styles.lanes} pointerEvents="box-none">
              {placed.map(({ event, lane, start, end }) => {
                const color = categoryColors[event.category] ?? colors.primary;
                const time = end === null ? `${event.startTime}〜` : `${event.startTime}–${event.endTime}`;
                const durationHeight = end === null ? 8 : (end - start) * minuteHeight;
                return (
                  <Pressable key={event.id} accessibilityRole="button" accessibilityLabel={`${time} ${event.title}`}
                    onPress={() => onOpen(event)}
                    style={[
                      styles.block,
                      { top: (start - startOfGrid) * minuteHeight, left: `${lane * 100 / lanes}%`, width: `${100 / lanes}%`, height: Math.max(minCardHeight, durationHeight) },
                    ]}>
                    <View style={[styles.blockBody, { backgroundColor: `${color}19` }]}>
                      <View style={[styles.duration, { height: durationHeight, backgroundColor: color }]} />
                      <Text style={styles.title} numberOfLines={1}>{event.title}</Text>
                      <Text style={styles.time} numberOfLines={1}>{time}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </TimelineViewport>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 12 },
  untimed: { minHeight: 44, paddingHorizontal: 10, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.primarySoft, borderRadius: 9, marginBottom: 7 },
  untimedLabel: { color: colors.navy, fontSize: 12, fontWeight: '700' },
  hint: { color: colors.navy, fontSize: 12, marginBottom: 7 },
  scrollContent: { flexGrow: 1 },
  grid: { flexGrow: 1, marginTop: 7 },
  hour: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', alignItems: 'center', height: 20 },
  hourLabel: { width: axisWidth, color: colors.navy, fontSize: 11, fontVariant: ['tabular-nums'] },
  line: { flex: 1, borderTopWidth: 1, borderColor: colors.line },
  lanes: { position: 'absolute', top: 10, left: axisWidth, right: 0, bottom: 0 },
  block: { position: 'absolute', paddingRight: 4 },
  blockBody: { flex: 1, paddingLeft: 8, paddingRight: 3, paddingTop: 6, borderRadius: 7, overflow: 'hidden' },
  duration: { position: 'absolute', left: 0, top: 0, width: 3 },
  title: { color: colors.ink, fontSize: 13, fontWeight: '800', flexShrink: 1 },
  time: { color: colors.navy, fontSize: 11, fontVariant: ['tabular-nums'], marginTop: 2 },
});
