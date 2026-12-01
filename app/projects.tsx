import React, { useState, useCallback, useEffect } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, Alert } from 'react-native';
import { FONTS, SPACING, Climb, CLIMB_TYPES } from '../utils/theme';
import { useTheme } from '../utils/ThemeContext';
import { useTabBarSpace } from '../components/BottomTabBar';
import { getAllClimbs, saveClimb, deleteClimb, getAllNamedProjects, deleteNamedProject, getAllSessions, NamedProject, setProjectsRefreshCallback } from '../utils/storage';
import { EmptyState, GradeBadge, HoldColorDot } from '../components/UI';
import { useOnTabReturn } from '../utils/HeaderScroll';
import SwipeableProjectCard from '../components/SwipeableProjectCard';
import AddProjectModal from '../components/AddProjectModal';
import LogClimbModal from '../components/LogClimbModal';
import ProjectDetailModal from '../components/ProjectDetailModal';
import { format, parseISO } from 'date-fns';
import { useNav } from '../utils/NavigationContext';
import { ClimbPreset, getAllPresets, deletePreset, setPresetsRefreshCallback } from '../utils/presets';
import PresetEditorModal, { presetClimbTitle } from '../components/PresetEditorModal';

interface PastProject {
  projectId: string; projectName?: string; grade: string; type: string;
  sentDate?: string; workDays: string[]; totalSessions: number;
}

export default function ProjectsScreen() {
  const { colors } = useTheme();
  const { tabResetCount } = useNav();
  const tabBarSpace = useTabBarSpace();

  useEffect(() => {
    if (tabResetCount['sessions']) { setDetailProject(null); setShowingPresets(false); }
  }, [tabResetCount['sessions']]);
  const [projects, setProjects] = useState<Climb[]>([]);
  const [namedProjects, setNamedProjects] = useState<NamedProject[]>([]);
  const [showingPast, setShowingPast] = useState(false);
  const [showingPresets, setShowingPresets] = useState(false);
  const [presets, setPresets] = useState<ClimbPreset[]>([]);
  const [presetEditorVisible, setPresetEditorVisible] = useState(false);
  const [editingPreset, setEditingPreset] = useState<ClimbPreset | undefined>();
  const [pastProjects, setPastProjects] = useState<PastProject[]>([]);
  const [workDays, setWorkDays] = React.useState<Record<string, string[]>>({});
  const [addModalVisible, setAddModalVisible] = useState(false);
  const [editingProject, setEditingProject] = useState<NamedProject | null>(null);
  const [detailProject, setDetailProject] = useState<NamedProject | null>(null);
  // Project to open in the edit form once its detail page has finished closing.
  const editAfterCloseRef = React.useRef<NamedProject | null>(null);
  const [projectsRefreshKey, setProjectsRefreshKey] = useState(0);

  const load = useCallback(async () => {
    const all = await getAllClimbs();
    setPresets(await getAllPresets());
    const namedProjects = await getAllNamedProjects();
    const sessions = await getAllSessions();
    const sessionDateMap: Record<string, string> = {};
    sessions.forEach(s => { sessionDateMap[s.id] = s.date; });

    const workDaysMap: Record<string, string[]> = {};
    all.filter(c => c.projectId && (c.attempts ?? 0) >= 1).forEach(c => {
      const pid = c.projectId!;
      const date = sessionDateMap[c.sessionId] || c.date.split('T')[0];
      if (!workDaysMap[pid]) workDaysMap[pid] = [];
      if (!workDaysMap[pid].includes(date)) workDaysMap[pid].push(date);
    });
    setWorkDays(workDaysMap);
    setNamedProjects(namedProjects);

    const sentProjectIds = new Set(
      all.filter(c => c.projectId && (c.outcome === 'send' || c.outcome === 'flash')).map(c => c.projectId!)
    );

    const projectsFromRegistry: Climb[] = namedProjects
      .filter(p => !sentProjectIds.has(p.id))
      .map(p => ({
        id: p.id, projectId: p.id, projectName: p.name, date: p.createdAt,
        sessionId: '', type: p.type as any, outcome: 'project' as any,
        styles: (p as any).styles ?? [], holdColor: p.holdColor as any, environment: 'outdoor' as any, grade: p.grade,
        gradeSystem: (p.grade.startsWith('V') || p.grade === 'VB' ? 'v-scale' : 'yds') as any,
        attempts: 0,
      }));
    setProjects(projectsFromRegistry);

    const projectMap: Record<string, { climbs: Climb[]; sent?: Climb }> = {};
    all.filter(c => c.projectId).forEach(c => {
      if (!projectMap[c.projectId!]) projectMap[c.projectId!] = { climbs: [] };
      if (c.outcome === 'send' || c.outcome === 'flash') projectMap[c.projectId!].sent = c;
      else projectMap[c.projectId!].climbs.push(c);
    });

    const past: PastProject[] = [];
    Object.entries(projectMap).forEach(([pid, data]) => {
      if (!data.sent) return;
      const allForProject = [...data.climbs, data.sent];
      const days = [...new Set(
        allForProject.filter(c => (c.attempts ?? 0) > 0)
          .map(c => sessionDateMap[c.sessionId] || c.date.split('T')[0])
      )];
      past.push({
        projectId: pid,
        projectName: data.sent.projectName || data.sent.routeName,
        grade: data.sent.grade, type: data.sent.type,
        sentDate: data.sent.date, workDays: days, totalSessions: days.length,
      });
    });
    past.sort((a, b) => b.totalSessions - a.totalSessions);
    setPastProjects(past);
  }, []);

  useEffect(() => { load(); }, []);
  useOnTabReturn(load);

  useEffect(() => {
    const refresh = () => { load(); setProjectsRefreshKey(k => k + 1); };
    setProjectsRefreshCallback(refresh);
    return () => setProjectsRefreshCallback(null);
  }, [load]);

  // Presets pulled down after login show up without leaving the tab
  useEffect(() => {
    setPresetsRefreshCallback(() => { getAllPresets().then(setPresets); });
    return () => setPresetsRefreshCallback(null);
  }, []);

  function handleDeletePreset(p: ClimbPreset) {
    Alert.alert('Delete Preset', `Delete "${p.name}"? Climbs you already logged from it stay.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        await deletePreset(p.id);
        setPresets(await getAllPresets());
      }},
    ]);
  }

  function renderPreset({ item }: { item: ClimbPreset }) {
    const grades = item.climbs.map(c => c.grade).filter(Boolean);
    const boards = [...new Set(item.climbs.map(c => c.boardName).filter(Boolean))];
    return (
      <SwipeableProjectCard onDelete={() => handleDeletePreset(item)}>
        <TouchableOpacity
          style={[styles.projectCard, { backgroundColor: colors.bgCard, borderColor: colors.border, borderLeftColor: colors.textSecondary }]}
          onPress={() => { setEditingPreset(item); setPresetEditorVisible(true); }}
          activeOpacity={0.75}
        >
          <View style={styles.projectCenter}>
            <Text style={[styles.projectName, { color: colors.textPrimary, fontFamily: FONTS.family.semibold }]} numberOfLines={1}>{item.name}</Text>
            <Text style={[styles.projectAge, { color: colors.textMuted }]} numberOfLines={1}>
              {item.climbs.length} {item.climbs.length === 1 ? 'climb' : 'climbs'}
              {boards.length ? ` · ${boards.join(', ')}` : ''}
            </Text>
            <Text style={[styles.projectMeta, { color: colors.accent }]} numberOfLines={1}>
              {grades.length ? grades.join(' · ') : item.climbs.map(presetClimbTitle).join(' · ')}
            </Text>
          </View>
          <Text style={[styles.chevron, { color: colors.textMuted }]}>›</Text>
        </TouchableOpacity>
      </SwipeableProjectCard>
    );
  }

  async function markAsSent(climb: Climb) {
    await saveClimb({ ...climb, outcome: 'send' });
    await load();
  }

  async function markAsUnsent(projectId: string) {
    const all = await getAllClimbs();
    const sentClimbs = all.filter(c => c.projectId === projectId && (c.outcome === 'send' || c.outcome === 'flash'));
    // One at a time: saveClimb rewrites the whole list, so parallel saves clobber each other
    for (const c of sentClimbs) await saveClimb({ ...c, outcome: 'attempt' });
    await load();
  }

  function handleDelete(id: string) {
    Alert.alert('Remove Project', 'Delete this project?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        await deleteNamedProject(id);
        const all = await getAllClimbs();
        await Promise.all(all.filter(c => c.projectId === id).map(c => deleteClimb(c.id)));
        await load();
      }},
    ]);
  }

  function renderCurrentProject({ item }: { item: Climb }) {
    const typeInfo = CLIMB_TYPES.find(t => t.id === item.type);
    const daysAgo = Math.floor((Date.now() - new Date(item.date).getTime()) / 86400000);
    const worked = (workDays[item.projectId!] || []).length;

    return (
      <SwipeableProjectCard
        onDelete={() => handleDelete(item.id)}
        onSend={() => markAsSent(item)}
      >
        <TouchableOpacity
          style={[styles.projectCard, { backgroundColor: colors.bgCard, borderColor: colors.border, borderLeftColor: colors.accent }]}
          onPress={() => {
            const np = namedProjects.find(p => p.id === item.projectId);
            if (np) setDetailProject(np);
          }}
          activeOpacity={0.75}
        >
          <View style={styles.projectLeft}>
            <GradeBadge grade={item.grade} outcome={item.outcome} />
            <Text style={[styles.projectType, { color: colors.textMuted }]}>{typeInfo?.label}</Text>
          </View>
          <View style={styles.projectCenter}>
            <View style={styles.projectNameRow}>
              {item.holdColor ? <HoldColorDot colorId={item.holdColor} /> : null}
              {(item.projectName || item.routeName)
                ? <Text style={[styles.projectName, { color: colors.textPrimary, fontFamily: FONTS.family.semibold, flexShrink: 1 }]} numberOfLines={1}>{item.projectName || item.routeName}</Text>
                : <Text style={[styles.projectNameEmpty, { color: colors.textMuted }]}>Unnamed project</Text>
              }
            </View>
            <Text style={[styles.projectAge, { color: colors.textMuted }]}>
              {daysAgo === 0 ? 'Today' : daysAgo === 1 ? 'Yesterday' : `${daysAgo}d ago`}
            </Text>
            {item.projectId && (
              <Text style={[styles.projectMeta, { color: colors.accent }]}>
                {worked} {worked === 1 ? 'day' : 'days'} worked
              </Text>
            )}
          </View>
          <Text style={[styles.chevron, { color: colors.textMuted }]}>›</Text>
        </TouchableOpacity>
      </SwipeableProjectCard>
    );
  }

  function renderPastProject({ item }: { item: PastProject }) {
    const typeInfo = CLIMB_TYPES.find(t => t.id === item.type);
    const sentDay = item.sentDate ? format(parseISO(item.sentDate.split('T')[0]), 'MMM d, yyyy') : null;
    const firstDay = item.workDays.length > 0 ? format(parseISO(item.workDays.sort()[0]), 'MMM d') : null;

    return (
      <SwipeableProjectCard
        onDelete={() => handleDelete(item.projectId)}
        onSend={() => markAsUnsent(item.projectId)}
        sendLabel="Project"
        sendColor={colors.accent}
      >
      <TouchableOpacity
        style={[styles.projectCard, styles.pastCard, { backgroundColor: colors.bgCard, borderColor: colors.border, borderLeftColor: colors.accentGreen }]}
        onPress={() => setDetailProject(
          namedProjects.find(p => p.id === item.projectId)
          // Past projects are built from climbs, so one may have no saved project record
          ?? { id: item.projectId, name: item.projectName || 'Unnamed', grade: item.grade, type: item.type, createdAt: item.sentDate ?? new Date().toISOString() },
        )}
        activeOpacity={0.75}
      >
        <View style={styles.projectLeft}>
          <GradeBadge grade={item.grade} outcome="send" />
          <Text style={[styles.projectType, { color: colors.textMuted }]}>{typeInfo?.label}</Text>
        </View>
        <View style={styles.projectCenter}>
          {item.projectName
            ? <Text style={[styles.projectName, { color: colors.textPrimary, fontFamily: FONTS.family.semibold }]} numberOfLines={1}>{item.projectName}</Text>
            : <Text style={[styles.projectNameEmpty, { color: colors.textMuted }]}>Unnamed</Text>
          }
          {sentDay && <Text style={[styles.projectAge, { color: colors.accentGreen }]}>Sent {sentDay}</Text>}
          <Text style={[styles.projectMeta, { color: colors.accent }]}>
            {item.totalSessions} {item.totalSessions === 1 ? 'session' : 'sessions'}
            {firstDay ? ` · from ${firstDay}` : ''}
          </Text>
        </View>
        <View style={[styles.sentBadge, { backgroundColor: colors.accentGreenSoft, borderColor: colors.accentGreen }]}>
          <Text style={[styles.sentBadgeTxt, { color: colors.accentGreen, fontFamily: FONTS.family.bold }]}>Sent</Text>
        </View>
        <Text style={[styles.chevron, { color: colors.textMuted }]}>›</Text>
      </TouchableOpacity>
      </SwipeableProjectCard>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.bg }]}>
      <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
        {/* Projects / Presets toggle */}
        <View style={[styles.segment, { backgroundColor: colors.bgElevated }]}>
          {([['projects', 'Projects'], ['presets', 'Presets']] as const).map(([id, label]) => {
            const selected = (id === 'presets') === showingPresets;
            return (
              <TouchableOpacity
                key={id}
                style={[styles.segmentBtn, selected && [styles.segmentBtnOn, { backgroundColor: colors.bgCard }]]}
                onPress={() => { setShowingPresets(id === 'presets'); setShowingPast(false); }}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                activeOpacity={0.8}
              >
                <Text style={[styles.segmentTxt, { color: selected ? colors.textPrimary : colors.textMuted, fontFamily: selected ? FONTS.family.semibold : FONTS.family.medium }]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
          {showingPresets ? (
            <TouchableOpacity
              style={[styles.topBtn, styles.topBtnCompact, { borderColor: colors.accent, backgroundColor: colors.accentSoft }]}
              onPress={() => { setEditingPreset(undefined); setPresetEditorVisible(true); }}
              accessibilityLabel="New preset"
            >
              <Text style={[styles.topBtnTxt, { color: colors.accent, fontFamily: FONTS.family.semibold }]}>+ New</Text>
            </TouchableOpacity>
          ) : showingPast ? (
            <TouchableOpacity
              style={[styles.topBtn, styles.topBtnCompact, { borderColor: colors.accent }]}
              onPress={() => setShowingPast(false)}
            >
              <Text style={[styles.topBtnTxt, { color: colors.accent, fontFamily: FONTS.family.medium }]}>← Current</Text>
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity
                style={[styles.topBtn, styles.topBtnCompact, { borderColor: colors.border }]}
                onPress={() => setShowingPast(true)}
              >
                <Text style={[styles.topBtnTxt, { color: colors.textSecondary, fontFamily: FONTS.family.medium }]}>Past</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.topBtn, styles.topBtnCompact, { borderColor: colors.accent, backgroundColor: colors.accentSoft }]}
                onPress={() => setAddModalVisible(true)}
                accessibilityLabel="Add project"
              >
                <Text style={[styles.topBtnTxt, { color: colors.accent, fontFamily: FONTS.family.semibold }]}>+ Add</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      {showingPresets ? (
        <FlatList
          data={presets}
          keyExtractor={item => item.id}
          renderItem={renderPreset}
          contentContainerStyle={[styles.list, { paddingBottom: tabBarSpace }]}
          ListEmptyComponent={
            <EmptyState icon="" title="No presets yet" subtitle={'Save a group of climbs you do every session, like a board warmup, then load it from an active session'} />
          }
        />
      ) : showingPast ? (
        <FlatList
          data={pastProjects}
          keyExtractor={item => item.projectId}
          renderItem={renderPastProject}
          contentContainerStyle={[styles.list, { paddingBottom: tabBarSpace }]}
          ListEmptyComponent={
            <EmptyState icon="" title="No sent projects yet" subtitle="Projects you send will appear here" />
          }
        />
      ) : (
        <FlatList
          data={projects}
          keyExtractor={item => item.id}
          renderItem={renderCurrentProject}
          contentContainerStyle={[styles.list, { paddingBottom: tabBarSpace }]}
          ListEmptyComponent={
            <EmptyState icon="" title="No active projects" subtitle={'Use \"+ Add Project\" to track a climb you want to work on'} />
          }
        />
      )}

      <PresetEditorModal
        visible={presetEditorVisible}
        existingPreset={editingPreset}
        onClose={() => setPresetEditorVisible(false)}
        onSaved={() => { getAllPresets().then(setPresets); }}
      />

      <AddProjectModal
        visible={addModalVisible}
        onClose={() => setAddModalVisible(false)}
        onSaved={load}
      />

      <AddProjectModal
        visible={!!editingProject}
        onClose={() => setEditingProject(null)}
        onSaved={() => { setEditingProject(null); load(); }}
        existingProject={editingProject ?? undefined}
      />

      <ProjectDetailModal
        visible={!!detailProject}
        project={detailProject}
        refreshKey={projectsRefreshKey}
        onClose={() => setDetailProject(null)}
        onEdit={() => {
          editAfterCloseRef.current = detailProject;
          setDetailProject(null);
        }}
        onClosed={() => {
          const project = editAfterCloseRef.current;
          editAfterCloseRef.current = null;
          if (project) setEditingProject(project);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topBar: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: SPACING.lg, paddingVertical: SPACING.md, borderBottomWidth: 1,
  },
  topBtn: { borderRadius: 8, borderWidth: 1, paddingHorizontal: SPACING.lg, paddingVertical: SPACING.sm },
  topBtnCompact: { paddingHorizontal: SPACING.md },
  segment: { flexDirection: 'row', borderRadius: 10, padding: 3 },
  segmentBtn: { paddingHorizontal: SPACING.md, paddingVertical: 6, borderRadius: 8 },
  segmentBtnOn: { shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 3, elevation: 2 },
  segmentTxt: { fontSize: FONTS.sizes.sm },
  topBtnTxt: { fontSize: FONTS.sizes.sm },
  list: { padding: SPACING.lg },
  projectCard: {
    borderRadius: 12, borderWidth: 1, borderLeftWidth: 3,
    padding: SPACING.md, marginBottom: SPACING.md,
    flexDirection: 'row', alignItems: 'center', gap: SPACING.md,
  },
  pastCard: { opacity: 0.9 },
  projectLeft: { alignItems: 'center', gap: SPACING.xs },
  projectNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  projectType: { fontSize: FONTS.sizes.xs, marginTop: 4, textAlign: 'center' },
  projectCenter: { flex: 1 },
  projectName: { fontSize: FONTS.sizes.md, marginBottom: 2 },
  projectNameEmpty: { fontSize: FONTS.sizes.md, fontStyle: 'italic', marginBottom: 2 },
  projectAge: { fontSize: FONTS.sizes.xs, marginBottom: 2 },
  projectMeta: { fontSize: FONTS.sizes.xs },
  chevron: { fontSize: 22 },
  sentBadge: { borderRadius: 8, borderWidth: 1, paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm },
  sentBadgeTxt: { fontSize: FONTS.sizes.sm },
});
