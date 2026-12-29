import React, { useState, useCallback, useEffect } from 'react';
import { Animated, View, Text, StyleSheet, FlatList, ScrollView, TouchableOpacity, Alert } from 'react-native';
import { FONTS, SPACING, Climb, CLIMB_TYPES } from '../utils/theme';
import { useTheme } from '../utils/ThemeContext';
import { useTabBarSpace } from '../components/BottomTabBar';
import { getAllClimbs, saveClimb, deleteClimb, getAllNamedProjects, deleteNamedProject, getAllSessions, NamedProject, setProjectsRefreshCallback, getProjectOrder, saveProjectOrder } from '../utils/storage';
import { EmptyState, GradeBadge, HoldColorDot } from '../components/UI';
import { useOnTabReturn, useTabActive } from '../utils/HeaderScroll';
import { usePageRise } from '../utils/usePageRise';
import SwipeToDelete from '../components/SwipeToDelete';
import ReorderList, { DragControls } from '../components/ReorderList';
import { orderClimbs } from '../utils/sessionHelpers';
import AddProjectModal from '../components/AddProjectModal';
import LogClimbModal from '../components/LogClimbModal';
import ProjectDetailModal from '../components/ProjectDetailModal';
import { format, parseISO } from 'date-fns';
import { useNav } from '../utils/NavigationContext';
import { ClimbPreset, presetBadge, presetCount, getAllPresets, deletePreset, setPresetsRefreshCallback } from '../utils/presets';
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
  // Hold a project to drag it into place: the page stops scrolling meanwhile,
  // except near the top and bottom edges (see ReorderList)
  const [dragging, setDragging] = useState(false);
  const listRef = React.useRef<ScrollView>(null);
  const listWrapRef = React.useRef<View>(null);
  const listTop = React.useRef(0);
  const listY = React.useRef(0);
  const listContentH = React.useRef(0);
  const listViewH = React.useRef(0);
  const autoScroll = {
    scrollTo: (y: number) => listRef.current?.scrollTo({ y, animated: false }),
    metrics: () => ({ offset: listY.current, contentH: listContentH.current, viewH: listViewH.current }),
    get topInset() { return listTop.current; },
    bottomInset: tabBarSpace,
  };

  // Each list eases up when it opens (once loaded), like the other pages; the
  // bar with the switch stays put
  const [loaded, setLoaded] = useState(false);
  const showing = useTabActive() && loaded;
  const currentRise = usePageRise(showing && !showingPresets && !showingPast);
  const pastRise = usePageRise(showing && !showingPresets && showingPast);
  const presetsRise = usePageRise(showing && showingPresets);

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
    // Your own order; projects added since you last moved one go on top
    setProjects(orderClimbs(projectsFromRegistry, await getProjectOrder()));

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

  useEffect(() => { load().finally(() => setLoaded(true)); }, []);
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
    const grades = item.climbs.map(presetBadge).filter(Boolean);
    const boards = [...new Set(item.climbs.map(c => c.boardName).filter(Boolean))];
    return (
      <SwipeToDelete radius={16} onDelete={() => handleDeletePreset(item)}>
        <TouchableOpacity
          style={[styles.projectCard, { backgroundColor: colors.bgCard }]}
          onPress={() => { setEditingPreset(item); setPresetEditorVisible(true); }}
          activeOpacity={0.75}
        >
          <View style={styles.projectCenter}>
            <Text style={[styles.projectName, { color: colors.textPrimary, fontFamily: FONTS.family.bold }]} numberOfLines={1}>{item.name}</Text>
            <Text style={[styles.projectAge, { color: colors.textSecondary }]} numberOfLines={1}>
              {presetCount(item.climbs)}
              {boards.length ? ` · ${boards.join(', ')}` : ''}
            </Text>
            <Text style={[styles.projectMeta, { color: colors.textPrimary }]} numberOfLines={1}>
              {grades.length ? grades.join(' · ') : item.climbs.map(presetClimbTitle).join(' · ')}
            </Text>
          </View>
          <Text style={[styles.chevron, { color: colors.textMuted }]}>›</Text>
        </TouchableOpacity>
      </SwipeToDelete>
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

  function handleReorder(next: Climb[]) {
    setProjects(next);
    saveProjectOrder(next.map(p => p.id));
  }

  function renderCurrentProject(item: Climb, drag: DragControls) {
    const typeInfo = CLIMB_TYPES.find(t => t.id === item.type);
    const daysAgo = Math.floor((Date.now() - new Date(item.date).getTime()) / 86400000);
    const worked = (workDays[item.projectId!] || []).length;

    return (
      <SwipeToDelete
        radius={16}
        disabled={drag.active}
        onDelete={() => handleDelete(item.id)}
        rightAction={{ label: 'Sent', color: colors.accentGreen, onPress: () => markAsSent(item) }}
      >
        <TouchableOpacity
          style={[styles.projectCard, { backgroundColor: colors.bgCard }]}
          onPress={() => {
            const np = namedProjects.find(p => p.id === item.projectId);
            if (np) setDetailProject(np);
          }}
          onLongPress={drag.startDrag}
          onPressOut={drag.endPress}
          delayLongPress={300}
          activeOpacity={0.75}
        >
          <View style={styles.projectLeft}>
            <GradeBadge solid grade={item.grade} outcome={item.outcome} />
          </View>
          <View style={styles.projectCenter}>
            <View style={styles.projectNameRow}>
              {item.holdColor ? <HoldColorDot colorId={item.holdColor} /> : null}
              {(item.projectName || item.routeName)
                ? <Text style={[styles.projectName, { color: colors.textPrimary, fontFamily: FONTS.family.bold, flexShrink: 1 }]} numberOfLines={1}>{item.projectName || item.routeName}</Text>
                : <Text style={[styles.projectNameEmpty, { color: colors.textMuted }]}>Unnamed project</Text>
              }
            </View>
            <Text style={[styles.projectAge, { color: colors.textSecondary }]}>
              {typeInfo ? `${typeInfo.label} · ` : ''}{daysAgo === 0 ? 'Today' : daysAgo === 1 ? 'Yesterday' : `${daysAgo}d ago`}
            </Text>
            {item.projectId && (
              <Text style={[styles.projectMeta, { color: colors.textPrimary }]}>
                {worked} {worked === 1 ? 'day' : 'days'} worked
              </Text>
            )}
          </View>
          <Text style={[styles.chevron, { color: colors.textMuted }]}>›</Text>
        </TouchableOpacity>
      </SwipeToDelete>
    );
  }

  function renderPastProject({ item }: { item: PastProject }) {
    const typeInfo = CLIMB_TYPES.find(t => t.id === item.type);
    const sentDay = item.sentDate ? format(parseISO(item.sentDate.split('T')[0]), 'MMM d, yyyy') : null;
    const firstDay = item.workDays.length > 0 ? format(parseISO(item.workDays.sort()[0]), 'MMM d') : null;

    return (
      <SwipeToDelete
        radius={16}
        onDelete={() => handleDelete(item.projectId)}
        rightAction={{ label: 'Project', color: colors.accent, onPress: () => markAsUnsent(item.projectId) }}
      >
      <TouchableOpacity
        style={[styles.projectCard, { backgroundColor: colors.bgCard }]}
        onPress={() => setDetailProject(
          namedProjects.find(p => p.id === item.projectId)
          // Past projects are built from climbs, so one may have no saved project record
          ?? { id: item.projectId, name: item.projectName || 'Unnamed', grade: item.grade, type: item.type, createdAt: item.sentDate ?? new Date().toISOString() },
        )}
        activeOpacity={0.75}
      >
        <View style={styles.projectLeft}>
          <GradeBadge solid grade={item.grade} outcome="send" />
        </View>
        <View style={styles.projectCenter}>
          {item.projectName
            ? <Text style={[styles.projectName, { color: colors.textPrimary, fontFamily: FONTS.family.bold }]} numberOfLines={1}>{item.projectName}</Text>
            : <Text style={[styles.projectNameEmpty, { color: colors.textMuted }]}>Unnamed</Text>
          }
          <Text style={[styles.projectAge, { color: colors.textSecondary }]}>{[typeInfo?.label, sentDay && `Sent ${sentDay}`].filter(Boolean).join(' · ')}</Text>
          <Text style={[styles.projectMeta, { color: colors.textPrimary }]}>
            {item.totalSessions} {item.totalSessions === 1 ? 'session' : 'sessions'}
            {firstDay ? ` · from ${firstDay}` : ''}
          </Text>
        </View>
        <View style={[styles.sentBadge, { backgroundColor: colors.accentGreen }]}>
          <Text style={[styles.sentBadgeTxt, { color: '#fff', fontFamily: FONTS.family.semibold }]}>Sent</Text>
        </View>
        <Text style={[styles.chevron, { color: colors.textMuted }]}>›</Text>
      </TouchableOpacity>
      </SwipeToDelete>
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
                style={[styles.segmentBtn, selected && { backgroundColor: colors.accent }]}
                onPress={() => { setShowingPresets(id === 'presets'); setShowingPast(false); }}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                activeOpacity={0.8}
              >
                <Text style={[styles.segmentTxt, { color: selected ? '#fff' : colors.textSecondary }]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
          {showingPresets ? (
            <TouchableOpacity
              style={[styles.topBtn, { backgroundColor: colors.accent }]}
              onPress={() => { setEditingPreset(undefined); setPresetEditorVisible(true); }}
              accessibilityLabel="New preset"
            >
              <Text style={[styles.topBtnTxt, { color: '#fff' }]}>+ New</Text>
            </TouchableOpacity>
          ) : showingPast ? (
            <TouchableOpacity
              style={[styles.topBtn, { backgroundColor: colors.bgElevated }]}
              onPress={() => setShowingPast(false)}
            >
              <Text style={[styles.topBtnTxt, { color: colors.textPrimary }]}>← Current</Text>
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity
                style={[styles.topBtn, { backgroundColor: colors.bgElevated }]}
                onPress={() => setShowingPast(true)}
              >
                <Text style={[styles.topBtnTxt, { color: colors.textPrimary }]}>Past</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.topBtn, { backgroundColor: colors.accent }]}
                onPress={() => setAddModalVisible(true)}
                accessibilityLabel="Add project"
              >
                <Text style={[styles.topBtnTxt, { color: '#fff' }]}>+ Add</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      {showingPresets ? (
        <Animated.View style={presetsRise}>
        <FlatList
          data={presets}
          keyExtractor={item => item.id}
          renderItem={renderPreset}
          contentContainerStyle={[styles.list, { paddingBottom: tabBarSpace }]}
          ListEmptyComponent={
            <EmptyState icon="" title="No presets yet" subtitle={'Save the climbs, hangs or lifts you do every session, like a board or hangboard warmup, then load it from an active session'} />
          }
        />
        </Animated.View>
      ) : showingPast ? (
        <Animated.View style={pastRise}>
        <FlatList
          data={pastProjects}
          keyExtractor={item => item.projectId}
          renderItem={renderPastProject}
          contentContainerStyle={[styles.list, { paddingBottom: tabBarSpace }]}
          ListEmptyComponent={
            <EmptyState icon="" title="No sent projects yet" subtitle="Projects you send will appear here" />
          }
        />
        </Animated.View>
      ) : (
        <Animated.View style={currentRise}>
        <View ref={listWrapRef} style={{ flex: 1 }}>
          <ScrollView
            ref={listRef}
            scrollEnabled={!dragging}
            onScroll={e => { listY.current = e.nativeEvent.contentOffset.y; }}
            scrollEventThrottle={16}
            onContentSizeChange={(_, h) => { listContentH.current = h; }}
            onLayout={e => { listViewH.current = e.nativeEvent.layout.height; }}
            contentContainerStyle={[styles.list, { paddingBottom: tabBarSpace }]}
          >
            {projects.length === 0 ? (
              <EmptyState icon="" title="No active projects" subtitle={'Tap "+ Add" to track a climb you want to work on'} />
            ) : (
              <ReorderList
                items={projects}
                keyOf={p => p.id}
                renderItem={renderCurrentProject}
                onReorder={handleReorder}
                onDragStart={() => {
                  listWrapRef.current?.measureInWindow((_x, y) => { listTop.current = y; });
                  setDragging(true);
                }}
                onDragEnd={() => setDragging(false)}
                autoScroll={autoScroll}
              />
            )}
          </ScrollView>
        </View>
        </Animated.View>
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
  topBtn: { borderRadius: 10, paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm },
  // Corners match the buttons beside it (Past, + Add)
  segment: { flexDirection: 'row', borderRadius: 10, padding: 3 },
  segmentBtn: { paddingHorizontal: SPACING.md, paddingVertical: 6, borderRadius: 7 },
  segmentTxt: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.semibold },
  topBtnTxt: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.semibold },
  list: { padding: SPACING.lg },
  // Same card as the climbs in an opened session
  projectCard: {
    borderRadius: 16, padding: SPACING.lg, marginBottom: SPACING.md,
    flexDirection: 'row', alignItems: 'center', gap: SPACING.md,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3,
  },
  // Fixed width so names line up whatever the grade
  projectLeft: { width: 72 },
  projectNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  projectCenter: { flex: 1 },
  projectName: { fontSize: FONTS.sizes.lg, letterSpacing: -0.3, marginBottom: 2 },
  projectNameEmpty: { fontSize: FONTS.sizes.md, fontStyle: 'italic', marginBottom: 2 },
  projectAge: { fontSize: FONTS.sizes.sm, marginBottom: 2 },
  projectMeta: { fontSize: FONTS.sizes.sm },
  chevron: { fontSize: 22 },
  sentBadge: { borderRadius: 6, paddingHorizontal: SPACING.sm, paddingVertical: 3 },
  sentBadgeTxt: { fontSize: FONTS.sizes.xs, letterSpacing: 0.5 },
});
