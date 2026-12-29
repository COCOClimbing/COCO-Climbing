import React, { useState, useEffect, useRef } from 'react';
import { Ionicons } from '@expo/vector-icons';
import BoldIcon from './BoldIcon';
import PressGrow from './PressGrow';
import Svg, { Path } from 'react-native-svg';
import {
  View, Text, StyleSheet, ScrollView, Modal,
  TouchableOpacity, TextInput, Alert, KeyboardAvoidingView, Platform, Image, ActivityIndicator
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import {
  FONTS, SPACING, CLIMB_TYPES, CLIMB_OUTCOMES,
  CLIMB_STYLES, ENVIRONMENTS, HOLD_COLORS,
  Climb, ClimbTypeId, OutcomeId, StyleId, EnvironmentId, HoldColorId
} from '../utils/theme';
import { useTheme } from '../utils/ThemeContext';
import { boardLabel } from '../utils/sessionHelpers';
import {
  saveClimb, createNewSession, generateId, getTodayISO,
  saveLastClimbType, getLastClimbType, getAllNamedProjects, getAllClimbs, saveNamedProject, projectEnvironment,
  saveLastGradeSystem, getLastGradeSystem, saveLastGrade, getLastGrade, setActiveSessionId, getAllSessions, saveSession,
  saveLastOutcome, getLastOutcome,
  saveLastEnvironment, getLastEnvironment,
} from '../utils/storage';
import { dropLongVideos, assetType, uploadExt, compressAndUpload, PICKER_OPTIONS, pickFromLibrary } from '../utils/mediaUpload';
import { clipUploadPath } from '../utils/mediaRetry';
import { videosLeftInSession, sourceMenuMessage, keepVideosWithinLimit } from '../utils/videoLimit';
import MediaThumb from './MediaThumb';
import { supabase } from '../utils/supabase';
import { useAuth } from '../utils/AuthContext';
import { Pill, Divider, HoldColorDot, onColor } from './UI';
import GradePicker, { GradeSystem } from './GradePicker';
import FriendPicker from './FriendPicker';
import LocationPicker from './LocationPicker';
import VideoPlaceholder, { isVideoUri } from './VideoPlaceholder';
import { removeMediaPrompt } from '../utils/media';

interface Props {
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
  existingClimb?: Climb;
  defaultSessionId?: string;
  sessionDate?: string;
  editProjectMode?: boolean; // hides environment + project picker, shows project name as title
  // New climb with these details already filled in (a preset placeholder);
  // you just pick the outcome and save
  prefill?: Partial<Climb>;
}

// Persists last-used outcome across modal opens within an app session
let _lastUsedOutcome: OutcomeId = 'send';

// One section of the form (label + its controls) in a rounded box that's
// invisible until you tap something inside it, then highlighted so you can see
// what you're editing. Only taps count; a drag (scrolling) doesn't.
function Section({ id, active, onActivate, activateOnTouch = false, onLayout, children }: {
  id: string; active: boolean; onActivate: (id: string) => void;
  onLayout?: (e: any) => void;
  // Light up as soon as a finger touches it (for the grade wheel, which you drag)
  activateOnTouch?: boolean;
  children: React.ReactNode;
}) {
  const { colors } = useTheme();
  const startY = useRef(0);
  return (
    <View
      onLayout={onLayout}
      onTouchStart={e => { startY.current = e.nativeEvent.pageY; if (activateOnTouch) onActivate(id); }}
      onTouchEnd={e => { if (Math.abs(e.nativeEvent.pageY - startY.current) < 10) onActivate(id); }}
      style={[styles.section, active && { borderColor: colors.accent, backgroundColor: colors.accent + '0F' }]}
    >
      {children}
    </View>
  );
}

export default function LogClimbModal({ visible, onClose, onSaved, existingClimb, defaultSessionId, sessionDate, editProjectMode, prefill }: Props) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const [saving, setSaving] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  // Notes box position: its spot inside the Details section plus that
  // section's spot in the form, so focusing Notes scrolls to the right place.
  const notesYRef = useRef(0);
  const detailsYRef = useRef(0);

  // Form state
  const [environment, setEnvironment]       = useState<EnvironmentId>('indoor');
  const [isProject, setIsProject]           = useState(false);
  const [climbType, setClimbType]           = useState<ClimbTypeId>('boulder');
  // Environment and Type usually stay the same between climbs, so once you've
  // logged before they start folded to just the current pick; tap one to
  // open that picker on its own.
  const [envOpen, setEnvOpen]               = useState(true);
  const [typeOpen, setTypeOpen]             = useState(true);
  // Section the user last tapped into; its box is highlighted.
  const [activeSection, setActiveSection]   = useState<string | null>(null);
  const [outcome, setOutcome]               = useState<OutcomeId>(_lastUsedOutcome);
  const [selectedStyles, setSelectedStyles] = useState<StyleId[]>([]);
  const [gradeSystem, setGradeSystem]       = useState<GradeSystem>('v-scale');
  const [grade, setGrade]                   = useState('V3');
  // True while the form holds prefilled details, so the "restore last grade
  // for this type" effect doesn't overwrite the prefilled grade
  const prefillActiveRef = useRef(false);
  const [routeName, setRouteName]           = useState(''); // Board climbs: the problem's name
  const [boardName, setBoardName]           = useState('');
  const [boardAngle, setBoardAngle]         = useState(''); // degrees, as typed
  const [location, setLocation]             = useState('');
  const [notes, setNotes]                   = useState('');
  const [attempts, setAttempts]             = useState('1');
  const [showGradePicker, setShowGradePicker] = useState(false);
  const [routine, setRoutine]               = useState('');
  const [holdColor, setHoldColor]           = useState<HoldColorId | undefined>();
  const [mediaItems, setMediaItems]         = useState<{ uri: string; type: 'photo' | 'video' }[]>([]);

  // Friends state
  const [friends, setFriends] = useState<{ id: string; name: string }[]>([]);

  // Location and friends live on the session: only ask for them on the session's
  // first climb (if not already set). After that they're edited from the session.
  const [askLocation, setAskLocation]       = useState(true);
  const [askFriends, setAskFriends]         = useState(true);

  // Project state
  const [selectedProjectId, setSelectedProjectId]   = useState<string | undefined>();
  const [newProjectName, setNewProjectName]         = useState('');
  const [existingProjects, setExistingProjects]     = useState<{id: string, name: string, grade: string, type: string, styles?: string[], holdColor?: string, environment?: 'indoor' | 'outdoor'}[]>([]);
  // Only projects for the picked Indoor/Outdoor (unknown ones show in both)
  const visibleProjects = existingProjects.filter(p =>
    !p.environment || p.environment === environment || p.id === selectedProjectId);

  // Load named projects
  useEffect(() => {
    if (visible) {
      Promise.all([getAllNamedProjects(), getAllClimbs()]).then(([projects, allClimbs]) => {
        // Sent projects (any send/flash on them, same rule as the Projects tab) are done,
        // so they're not offered again — except the one the climb being edited belongs to
        const sentIds = new Set(
          allClimbs.filter(c => c.projectId && (c.outcome === 'send' || c.outcome === 'flash')).map(c => c.projectId!)
        );
        setExistingProjects(projects
          .filter(p => !sentIds.has(p.id) || p.id === existingClimb?.projectId)
          .map(p => ({ id: p.id, name: p.name, grade: p.grade, type: p.type, styles: p.styles, holdColor: p.holdColor, environment: projectEnvironment(p, allClimbs) })));
      });
      // Board + angle used earlier in this session (latest Board climb with a board name)
      const boardSessionId = existingClimb?.sessionId || defaultSessionId;
      setSessionBoard(null);
      if (boardSessionId) {
        getAllClimbs().then(all => {
          // (older Board climbs kept the board in routeName)
          const latest = all
            .filter(c => c.sessionId === boardSessionId && c.type === 'board' && (c.boardName || c.routeName) && c.id !== existingClimb?.id)
            .sort((a, b) => b.date.localeCompare(a.date))[0];
          setSessionBoard(latest ? {
            name: latest.boardName || latest.routeName!,
            angle: latest.boardAngle != null ? String(latest.boardAngle) : '',
          } : null);
        });
      }
      // Load friends + location from the session
      if (defaultSessionId) {
        Promise.all([getAllSessions(), getAllClimbs()]).then(([sessions, allClimbs]) => {
          const session = sessions.find(s => s.id === defaultSessionId);
          // Only the session's first climb asks; after that they're edited
          // from the session screen, filled in or not.
          const firstClimb = !allClimbs.some(c => c.sessionId === defaultSessionId);
          const raw = session?.friends ?? [];
          // Normalize legacy string[] format
          const normalized = raw.map((f: any) =>
            typeof f === 'string' ? { id: f, name: f } : f
          );
          setFriends(normalized);
          setAskLocation(!existingClimb && firstClimb && !session?.location);
          setAskFriends(!existingClimb && firstClimb && normalized.length === 0);
        });
      } else {
        setFriends([]);
        setAskLocation(!existingClimb);
        setAskFriends(!existingClimb);
      }
    }
  }, [visible, defaultSessionId, existingClimb]);

  async function restoreLastGrade(type: ClimbTypeId) {
    if (type === 'boulder' || type === 'board') {
      const sys = await getLastGradeSystem(type);
      const resolved = sys && ['v-scale', 'font', 'custom'].includes(sys) ? sys : 'v-scale';
      setGradeSystem(resolved as GradeSystem);
      setGrade((await getLastGrade(type)) ?? (resolved === 'font' ? '6a' : resolved === 'custom' ? '' : 'V3'));
    } else if (type !== 'hangboard' && type !== 'lift') {
      const sys = await getLastGradeSystem(type);
      const resolved = sys && ['yds', 'french', 'british', 'custom'].includes(sys) ? sys : 'yds';
      setGradeSystem(resolved as GradeSystem);
      setGrade((await getLastGrade(type)) ?? (resolved === 'yds' ? '5.10a' : resolved === 'french' ? '6a' : resolved === 'custom' ? '' : 'VS'));
    }
  }

  // Fold Environment + Type once they've been chosen for this session: when
  // editing a climb, or when the session already has a climb logged. The
  // first climb of a session (including a brand-new one) shows both pickers.
  useEffect(() => {
    if (!visible) return;
    // Start the highlight where you'd go first: Environment on a session's
    // first climb (pickers open), Grade once they're folded.
    const fold = (open: boolean) => {
      setEnvOpen(open); setTypeOpen(open);
      // (Hangs and lifts have a routine instead of a grade)
      const type = existingClimb?.type ?? prefill?.type;
      setActiveSection(open ? 'env' : type === 'hangboard' || type === 'lift' ? 'routine' : 'grade');
    };
    if (existingClimb || prefill) { fold(false); return; }
    fold(true);
    if (!defaultSessionId) return;
    let cancelled = false;
    getAllClimbs().then(all => {
      if (!cancelled && all.some(c => c.sessionId === defaultSessionId)) fold(false);
    });
    return () => { cancelled = true; };
  }, [visible, existingClimb, defaultSessionId, prefill]);

  // Load last climb type, grade system, grade, and outcome for new climbs
  useEffect(() => {
    if (!existingClimb && visible) {
      getLastOutcome().then(last => {
        if (last) { _lastUsedOutcome = last as OutcomeId; setOutcome(last as OutcomeId); }
      });
      // Prefilled details are applied by the "load existing climb" effect below
      if (prefill) return;
      prefillActiveRef.current = false;
      getLastEnvironment().then(last => {
        if (last) setEnvironment(last as EnvironmentId);
      });
      getLastClimbType().then(async last => {
        const type = (last as ClimbTypeId) || 'boulder';
        setClimbType(type);
        await restoreLastGrade(type);
      });
    }
  }, [visible, existingClimb, prefill]);

  // When climb type changes, restore last used grade system and grade for that type
  useEffect(() => {
    if (existingClimb || prefillActiveRef.current) return;
    restoreLastGrade(climbType);
  }, [climbType]);

  // Custom grades aren't offered for projects (project records only store grade text
  // and re-infer the system from it), so drop back to a standard grade if Project is picked.
  useEffect(() => {
    if (isProject && gradeSystem === 'custom') {
      const boulder = climbType === 'boulder' || climbType === 'board';
      setGradeSystem(boulder ? 'v-scale' : 'yds');
      setGrade(boulder ? 'V3' : '5.10a');
    }
  }, [isProject, gradeSystem]);

  // Load existing climb data
  useEffect(() => {
    if (existingClimb) {
      setEnvironment(existingClimb.environment);
      setIsProject(existingClimb.outcome === 'project' || !!existingClimb.projectId);
      setClimbType(existingClimb.type);
      setOutcome(existingClimb.outcome === 'project' ? 'attempt' : existingClimb.outcome);
      setSelectedStyles(existingClimb.styles);
      setHoldColor(existingClimb.holdColor);
      setGradeSystem(existingClimb.gradeSystem);
      setGrade(existingClimb.grade);
      // Board climbs from before boardName existed kept the board in routeName
      const legacyBoard = existingClimb.type === 'board' && !existingClimb.boardName && !!existingClimb.routeName;
      setRouteName(legacyBoard ? '' : (existingClimb.routeName || ''));
      setBoardName(legacyBoard ? existingClimb.routeName! : (existingClimb.boardName || ''));
      setBoardAngle(existingClimb.boardAngle != null ? String(existingClimb.boardAngle) : '');
      setLocation(existingClimb.location || '');
      setNotes(existingClimb.notes || '');
      setRoutine(existingClimb.routine || '');
      setAttempts(String(existingClimb.attempts || 1));
      setSelectedProjectId(existingClimb.projectId);
      setNewProjectName(existingClimb.projectName && !existingClimb.projectId ? existingClimb.projectName : '');
      // Load existing media — prefer the new array, fall back to legacy single field
      if (existingClimb.mediaUris && existingClimb.mediaUris.length > 0) {
        setMediaItems(existingClimb.mediaUris.map((uri, i) => ({ uri, type: existingClimb.mediaTypes?.[i] ?? 'photo' })));
      } else if (existingClimb.mediaUri) {
        setMediaItems([{ uri: existingClimb.mediaUri, type: existingClimb.mediaType ?? 'photo' }]);
      } else {
        setMediaItems([]);
      }
    } else {
      resetForm();
      if (prefill && visible) applyPrefill(prefill);
    }
  }, [existingClimb, visible, prefill]);

  function applyPrefill(p: Partial<Climb>) {
    prefillActiveRef.current = true;
    if (p.environment) setEnvironment(p.environment);
    if (p.type) setClimbType(p.type);
    if (p.gradeSystem) setGradeSystem(p.gradeSystem as GradeSystem);
    if (p.grade != null) setGrade(p.grade);
    setRouteName(p.routeName || '');
    setBoardName(p.boardName || '');
    setBoardAngle(p.boardAngle != null ? String(p.boardAngle) : '');
    setHoldColor(p.holdColor);
    setSelectedStyles(p.styles ?? []);
    setRoutine(p.routine || '');
  }



  function resetForm() {
    prefillActiveRef.current = false;
    setEnvironment('indoor');
    setIsProject(false);
    setClimbType('boulder');
    setOutcome(_lastUsedOutcome);
    setSelectedStyles([]);
    setHoldColor(undefined);
    setGradeSystem('v-scale');
    setGrade('V3');
    setRouteName('');
    setBoardName('');
    setBoardAngle('');
    setLocation('');
    setNotes('');
    setAttempts('1');
    setRoutine('');
    setSelectedProjectId(undefined);
    setNewProjectName('');
    setMediaItems([]);
    setShowGradePicker(false);
    setFriends([]);
  }

  function toggleStyle(styleId: StyleId) {
    setSelectedStyles(prev => prev.includes(styleId) ? prev.filter(s => s !== styleId) : [...prev, styleId]);
  }

  // When picking an existing project, auto-populate grade, type, etc.
  function selectExistingProject(p: {id: string, name: string, grade: string, type: string, styles?: string[], holdColor?: string}) {
    setSelectedProjectId(p.id);
    setNewProjectName('');
    setGrade(p.grade);
    // Set grade system based on grade
    if (p.grade.startsWith('V') || p.grade === 'VB') {
      setGradeSystem('v-scale');
    } else {
      setGradeSystem('yds');
    }
    if (p.type) setClimbType(p.type as ClimbTypeId);
    // Styles live on the project, so bring them back with it
    if (p.styles?.length) setSelectedStyles(p.styles as StyleId[]);
    if (p.holdColor) setHoldColor(p.holdColor as HoldColorId);
  }

  async function pickPhoto() {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') { Alert.alert('Permission needed', 'Please allow access to your photo library in Settings.'); return; }
    const videosLeft = await climbVideosLeft();
    const result = await pickFromLibrary();
    if (!result.canceled && result.assets.length > 0) {
      const assets = keepVideosWithinLimit(dropLongVideos(result.assets), videosLeft);
      setMediaItems(prev => [...prev, ...assets.map(a => ({ uri: a.uri, type: assetType(a) }))]);
    }
  }

  async function takePhoto() {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') { Alert.alert('Permission needed', 'Please allow camera access in Settings.'); return; }
    const videosLeft = await climbVideosLeft();
    const result = await ImagePicker.launchCameraAsync(PICKER_OPTIONS);
    if (result.canceled || !result.assets[0]) return;
    const [asset] = keepVideosWithinLimit(result.assets.slice(0, 1), videosLeft);
    if (asset) setMediaItems(prev => [...prev, { uri: asset.uri, type: assetType(asset) }]);
  }

  // Videos count toward the session's limit: the session's own, other climbs
  // in it, and the ones on this form (this climb's saved media is on the form)
  function climbVideosLeft() {
    return videosLeftInSession(defaultSessionId || existingClimb?.sessionId, mediaItems, { skipClimbId: existingClimb?.id });
  }

  async function showMediaOptions() {
    Alert.alert('Add Photo or Video', sourceMenuMessage(await climbVideosLeft()), [
      { text: 'Camera',        onPress: () => takePhoto() },
      { text: 'Photo Library', onPress: () => pickPhoto() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  const isTraining = climbType === 'hangboard' || climbType === 'lift';
  // Folded Type pill: "Board · Kilter" once the board is named
  const typeLabel = (CLIMB_TYPES.find(t => t.id === climbType)?.label ?? '')
    + (climbType === 'board' && boardName.trim() ? ` · ${boardLabel(boardName, boardAngle)}` : '');

  const currentProjectName = selectedProjectId
    ? existingProjects.find(p => p.id === selectedProjectId)?.name
    : newProjectName.trim() || undefined;

  // "Project" switch while editing: ask for a name, then mark the climb as a new
  // project (created on save). Cancel or a blank name leaves it off.
  // Project button while editing: opens the name card (styled like the end-session
  // prompt). Saving marks the climb as a new project, created when the climb is saved.
  // Which name the card is asking for (a project, or the board for Board climbs); null = closed
  const [namePrompt, setNamePrompt] = useState<'project' | 'board' | null>(null);
  const namePromptOpen = namePrompt !== null;
  const setNamePromptOpen = (open: boolean) => setNamePrompt(open ? 'project' : null);
  const promptNameValue = useRef('');
  // Board + angle from this session's latest Board climb, so new Board climbs reuse them
  const [sessionBoard, setSessionBoard] = useState<{ name: string; angle: string } | null>(null);
  const promptAngleValue = useRef('');
  function askBoardName() {
    promptNameValue.current = boardName || sessionBoard?.name || '';
    promptAngleValue.current = boardAngle || sessionBoard?.angle || '';
    setNamePrompt('board');
  }
  function saveBoardName() {
    const name = promptNameValue.current.trim();
    if (!name) return;
    const angle = promptAngleValue.current.replace(/[^0-9]/g, '');
    setNamePrompt(null);
    setBoardName(name);
    setBoardAngle(angle);
    setSessionBoard({ name, angle });
  }
  // New climb that opens on Board (last type used): fill in the session's board
  useEffect(() => {
    if (!existingClimb && climbType === 'board' && !boardName && sessionBoard) {
      setBoardName(sessionBoard.name); setBoardAngle(sessionBoard.angle);
    }
  }, [climbType, sessionBoard]);

  function pickClimbType(id: ClimbTypeId) {
    // Changing the type by hand: go back to that type's last-used grade
    prefillActiveRef.current = false;
    const wasBoard = climbType === 'board';
    setClimbType(id);
    if (id === 'board' && !wasBoard) {
      // Same board as earlier in the session unless changed; otherwise ask
      setRouteName('');
      if (sessionBoard) { setBoardName(sessionBoard.name); setBoardAngle(sessionBoard.angle); }
      else askBoardName();
    } else if (id !== 'board' && wasBoard) {
      setRouteName(''); setBoardName(''); setBoardAngle('');
    }
  }
  // Set when Save opened the name card because the project had no name:
  // naming it then finishes the save
  const saveAfterNameRef = useRef(false);
  function askProjectName() {
    saveAfterNameRef.current = false;
    promptNameValue.current = routeName || '';
    setNamePromptOpen(true);
  }
  function saveProjectName() {
    const trimmed = promptNameValue.current.trim();
    if (!trimmed) return;
    setNamePromptOpen(false);
    if (saveAfterNameRef.current) {
      saveAfterNameRef.current = false;
      setSelectedProjectId(undefined);
      setNewProjectName(trimmed);
      handleSave(trimmed);
      return;
    }
    setSelectedProjectId(undefined);
    setNewProjectName(trimmed);
    setIsProject(true);
    // Projects are logged as attempts (same rule as the Project pill)
    if (outcome === 'send' || outcome === 'flash') setOutcome('attempt');
  }

  // Named after the clip's own file, not its position (see clipUploadPath)
  async function uploadMedia(localUri: string, climbId: string, type: 'photo' | 'video'): Promise<string> {
    const path = clipUploadPath(user!.id, climbId, localUri, uploadExt(type));
    const { data: { session } } = await supabase.auth.getSession();
    return compressAndUpload(localUri, type, path, session?.access_token ?? '');
  }

  async function handleSave(nameOverride?: string) {
    const newName = (typeof nameOverride === 'string' ? nameOverride : newProjectName).trim();
    // A project needs a name: ask for one instead of saving an unnamed project
    if (!editProjectMode && isProject && !selectedProjectId && !newName) {
      saveAfterNameRef.current = true;
      promptNameValue.current = routeName || '';
      setNamePromptOpen(true);
      return;
    }
    if (!isTraining && gradeSystem === 'custom' && !grade.trim()) {
      Alert.alert('Enter a grade', 'Type the grade your gym uses, or pick another grade system.');
      return;
    }
    setSaving(true);
    // Hold color can only be picked indoors (not on a board); elsewhere the project keeps the one it has
    const canPickHold = environment === 'indoor' && !isTraining && climbType !== 'board';
    const projectHoldColor = canPickHold ? holdColor : undefined;
    const projectEnv: 'indoor' | 'outdoor' = environment === 'outdoor' ? 'outdoor' : 'indoor';
    try {
      // In editProjectMode, only update the project registry + linked climbs — no session touch
      if (editProjectMode && existingClimb?.projectId) {
        const namedProjects = await getAllNamedProjects();
        const np = namedProjects.find(p => p.id === existingClimb.projectId);
        if (np) {
          await saveNamedProject({ ...np, grade, type: climbType, styles: selectedStyles, holdColor: canPickHold ? holdColor : np.holdColor });
        }
        const all = await getAllClimbs();
        const gs = (grade.startsWith('V') || grade === 'VB' ? 'v-scale' : 'yds') as any;
        // One at a time: saveClimb rewrites the whole list, so parallel saves clobber each other
        for (const c of all.filter(c => c.projectId === existingClimb.projectId)) {
          await saveClimb({ ...c, grade, gradeSystem: gs, type: climbType, styles: selectedStyles });
        }
        onSaved();
        onClose();
        resetForm();
        return;
      }

      let sessionId = defaultSessionId || existingClimb?.sessionId;
      if (!sessionId) {
        // No session supplied — create a fresh one and mark it active
        sessionId = await createNewSession(environment, location || undefined);
        setActiveSessionId(sessionId);
      }

      // Determine final outcome
      let finalOutcome: OutcomeId = outcome;
      _lastUsedOutcome = finalOutcome;

      // Handle project name
      let projId = selectedProjectId;
      let projName = selectedProjectId
        ? existingProjects.find(p => p.id === selectedProjectId)?.name
        : newName || undefined;

      if (isProject && newName && !selectedProjectId) {
        projId = generateId();
        await saveNamedProject({
          id: projId,
          name: newName,
          grade,
          type: climbType,
          styles: selectedStyles,
          holdColor: projectHoldColor,
          environment: projectEnv,
          createdAt: new Date().toISOString(),
        });
      } else if (isProject && selectedProjectId) {
        // Keep the project's styles, hold color and indoor/outdoor in step with this attempt
        const np = (await getAllNamedProjects()).find(p => p.id === selectedProjectId);
        const sameStyles = np && (np.styles ?? []).length === selectedStyles.length
          && selectedStyles.every(s => (np.styles ?? []).includes(s));
        const nextHold = canPickHold ? holdColor : np?.holdColor;
        if (np && (!sameStyles || np.holdColor !== nextHold || np.environment !== projectEnv)) {
          await saveNamedProject({ ...np, styles: selectedStyles, holdColor: nextHold, environment: projectEnv });
        }
      }

      await saveLastClimbType(climbType);
      await saveLastOutcome(finalOutcome);
      await saveLastEnvironment(environment);
      if (!isTraining) {
        await saveLastGradeSystem(climbType, gradeSystem);
        await saveLastGrade(climbType, grade.trim());
      }

      const climbId = existingClimb?.id || generateId();

      // Upload media items to Supabase — new local files only
      const finalMediaUris: string[] = [];
      const finalMediaTypes: ('photo' | 'video')[] = [];
      for (let i = 0; i < mediaItems.length; i++) {
        const item = mediaItems[i];
        if (user && !item.uri.startsWith('http')) {
          try {
            const url = await uploadMedia(item.uri, climbId, item.type);
            finalMediaUris.push(url);
            finalMediaTypes.push(item.type);
          } catch {
            // Upload failed — save local URI so media is never lost
            finalMediaUris.push(item.uri);
            finalMediaTypes.push(item.type);
          }
        } else {
          finalMediaUris.push(item.uri);
          finalMediaTypes.push(item.type);
        }
      }

      const climb: Climb = {
        id: climbId,
        date: existingClimb?.date || new Date().toISOString(),
        sessionId,
        type: climbType,
        outcome: finalOutcome,
        styles: selectedStyles,
        environment,
        grade: isTraining ? '' : grade.trim(),
        gradeSystem: isTraining ? 'v-scale' : gradeSystem,
        routeName: routeName.trim() || undefined,
        boardName: climbType === 'board' && boardName.trim() ? boardName.trim() : undefined,
        boardAngle: climbType === 'board' && boardAngle && !isNaN(parseInt(boardAngle)) ? parseInt(boardAngle) : undefined,
        // Location is stored on the session, not the climb. Editing an older climb
        // that still carries its own location leaves it untouched.
        location: existingClimb?.location,
        notes: notes || undefined,
        routine: isTraining && routine.trim() ? routine.trim() : undefined,
        attempts: parseInt(attempts) || 1,
        mediaUris: finalMediaUris.length > 0 ? finalMediaUris : undefined,
        mediaTypes: finalMediaTypes.length > 0 ? finalMediaTypes : undefined,
        mediaUri: finalMediaUris[0] || undefined,
        mediaType: finalMediaTypes[0] || undefined,
        projectId: isProject ? projId : undefined,
        projectName: isProject ? projName : undefined,
        // Hold color only applies to indoor, non-training, non-board climbs — this also
        // drops a color picked earlier and then hidden by switching to outdoor/training/board.
        holdColor: environment === 'indoor' && !isTraining && climbType !== 'board' ? holdColor : undefined,
      };

      await saveClimb(climb);

      // Persist newly picked friends / location to the session
      const setFriendsOnSession = askFriends && friends.length > 0;
      const setLocationOnSession = askLocation && !!location;
      if (setFriendsOnSession || setLocationOnSession) {
        const sessions = await getAllSessions();
        const session = sessions.find(s => s.id === sessionId);
        if (session) {
          await saveSession({
            ...session,
            ...(setFriendsOnSession ? { friends } : {}),
            ...(setLocationOnSession ? { location } : {}),
          });
        }
      }

      onSaved();
      onClose();
      resetForm();
    } catch (e) {
      Alert.alert('Error', 'Could not save climb. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={[styles.container, { backgroundColor: colors.bg }]}>

          {/* Header */}
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            {/* Round back (cancel) and check (save) buttons, like the app's other round buttons */}
            <PressGrow onPress={onClose} style={[styles.roundBtn, { backgroundColor: colors.bgCard }]} accessibilityLabel="Cancel">
              {pressed => <BoldIcon name="chevron-back" size={24} color={colors.textPrimary} weight={pressed ? 0.5 : 0} />}
            </PressGrow>
            <View style={{ alignItems: 'center', flex: 1 }}>
              <Text style={[styles.headerTitle, { color: colors.textPrimary, fontFamily: FONTS.family.bold }]}>
                {editProjectMode
                  ? (existingClimb?.projectName || existingClimb?.routeName || 'Edit Project')
                  : existingClimb ? 'Edit Climb' : 'Log Climb'}
              </Text>
              {editProjectMode && (
                <Text style={{ color: colors.textMuted, fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.regular, marginTop: 2 }}>
                  Edit grade, type, or style
                </Text>
              )}
              {sessionDate && !existingClimb && !editProjectMode && (
                <Text style={{ color: colors.accent, fontSize: FONTS.sizes.xs, fontFamily: FONTS.family.medium, marginTop: 2 }}>
                  {sessionDate}
                </Text>
              )}
            </View>
            <PressGrow onPress={() => handleSave()} style={[styles.roundBtn, { backgroundColor: colors.accent }, saving && { opacity: 0.6 }]} disabled={saving} accessibilityLabel="Save">
              {pressed => saving
                ? <ActivityIndicator size="small" color="#fff" />
                : (
                  // Same path as Ionicons' checkmark, but at the back arrow's
                  // line weight (48) so the two buttons match
                  <Svg width={24} height={24} viewBox="0 0 512 512">
                    <Path d="M416 128L192 384l-96-96" fill="none" stroke="#fff" strokeWidth={pressed ? 60 : 48} strokeLinecap="round" strokeLinejoin="round" />
                  </Svg>
                )}
            </PressGrow>
          </View>

          <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">

            {/* Folded Environment / Type: just the current pick; tapping a pill
                opens that picker. While both are folded they share one row. */}
            {!editProjectMode && (() => {
              const typeInfo = CLIMB_TYPES.find(t => t.id === climbType);
              const typeHidden = isProject && !!selectedProjectId;
              const envLabel = ENVIRONMENTS.find(e => e.id === environment)?.label ?? 'Indoor';
              const foldedPill = (label: string, color: string, onPress: () => void, key: string) => (
                <TouchableOpacity key={key} onPress={onPress} activeOpacity={0.7}
                  style={[styles.pill, styles.summaryPill, { backgroundColor: color }]}>
                  <View style={styles.summaryPillInner}>
                    <Text style={[styles.pillText, { color: onColor(color) }]}>{label}</Text>
                    <Ionicons name="chevron-down" size={13} color={onColor(color)} />
                  </View>
                </TouchableOpacity>
              );
              const envPills = [
                foldedPill(envLabel, colors.accent, () => setEnvOpen(true), 'env'),
                ...(isProject ? [foldedPill('Project', colors.accent, () => setEnvOpen(true), 'proj')] : []),
              ];
              const typePill = !typeHidden && typeInfo
                ? foldedPill(typeLabel, typeInfo.color, () => setTypeOpen(true), 'type')
                : null;
              const showEnvFold = !envOpen;
              // Type joins this row only while Environment is folded too;
              // otherwise it folds in its own spot below.
              const showTypeHere = !envOpen && !typeOpen && !!typePill;
              if (!showEnvFold) return null;
              return (
                <>
                  <Section id="env" active={activeSection === 'env'} onActivate={setActiveSection}>
                  <View style={styles.setupSummaryPills}>
                    {envPills}
                    {showTypeHere && typePill}
                  </View>
                  </Section>
                  <Divider />
                </>
              );
            })()}

            {/* Environment + Project — hidden in editProjectMode */}
            {!editProjectMode && envOpen && (
              <>
                <Section id="env" active={activeSection === 'env'} onActivate={setActiveSection}>
                <Text style={[styles.label, { color: colors.textPrimary }]}>Environment</Text>
                <View style={styles.row}>
                  {/* Indoor/Outdoor stays picked alongside Project: it decides which
                      projects are listed (and whether hold color applies) */}
                  {ENVIRONMENTS.map(env => (
                    <Pill solid key={env.id} label={env.label} selected={environment === env.id}
                      onPress={() => {
                        setEnvironment(env.id);
                        const sel = existingProjects.find(p => p.id === selectedProjectId);
                        if (sel?.environment && sel.environment !== env.id) setSelectedProjectId(undefined);
                      }} />
                  ))}
                  <Pill solid
                    label="Project"
                    selected={isProject}
                    color={colors.accent}
                    onPress={() => {
                      const next = !isProject;
                      setIsProject(next);
                      if (next && (outcome === 'send' || outcome === 'flash')) setOutcome('attempt');
                    }}
                  />
                </View>
                </Section>
                <Divider />
              </>
            )}

            {/* Project picker — shown when Project is toggled on (not in editProjectMode) */}
            {!editProjectMode && isProject && (
              <>
                <Section id="project" active={activeSection === 'project'} onActivate={setActiveSection}>
                <Text style={[styles.label, { color: colors.textPrimary }]}>Project</Text>
                {visibleProjects.length > 0 && (
                  <View style={styles.row}>
                    {visibleProjects.map(p => (
                      <Pill solid
                        key={p.id}
                        label={`${p.name} (${p.grade})`}
                        selected={selectedProjectId === p.id}
                        onPress={() => selectExistingProject(p)}
                        color={colors.accentGold}
                        small
                      />
                    ))}
                  </View>
                )}
                <TextInput
                  style={[styles.input, { backgroundColor: colors.bgElevated, borderColor: 'transparent', color: colors.textPrimary, fontFamily: FONTS.family.regular }]}
                  placeholder="+ New project name..."
                  placeholderTextColor={colors.textMuted}
                  value={newProjectName}
                  onChangeText={t => { setNewProjectName(t); setSelectedProjectId(undefined); }}
                />
                </Section>
                <Divider />
              </>
            )}

            {/* Type + Grade — hidden when an existing project is selected */}
            {!(isProject && !!selectedProjectId) && (
              <>
                {!typeOpen && envOpen && !editProjectMode && (() => {
                  const typeInfo = CLIMB_TYPES.find(t => t.id === climbType);
                  if (!typeInfo) return null;
                  return (
                    <>
                      <Section id="type" active={activeSection === 'type'} onActivate={setActiveSection}>
                      <View style={styles.setupSummaryPills}>
                        <TouchableOpacity onPress={() => setTypeOpen(true)} activeOpacity={0.7}
                          style={[styles.pill, styles.summaryPill, { backgroundColor: typeInfo.color }]}>
                          <View style={styles.summaryPillInner}>
                            <Text style={[styles.pillText, { color: onColor(typeInfo.color) }]}>{typeLabel}</Text>
                            <Ionicons name="chevron-down" size={13} color={onColor(typeInfo.color)} />
                          </View>
                        </TouchableOpacity>
                      </View>
                      </Section>
                      <Divider />
                    </>
                  );
                })()}
                {(typeOpen || editProjectMode) && (
                <>
                <Section id="type" active={activeSection === 'type'} onActivate={setActiveSection}>
                <Text style={[styles.label, { color: colors.textPrimary }]}>Type</Text>
                <View style={styles.row}>
                  {CLIMB_TYPES.map(ct => (
                    <TouchableOpacity
                      key={ct.id}
                      onPress={() => {
                        pickClimbType(ct.id);
                        if (!['top_rope', 'sport', 'trad'].includes(ct.id) && outcome === 'hang') {
                          setOutcome('send');
                        }
                      }}
                      activeOpacity={0.7}
                      style={[
                        styles.pill,
                        { backgroundColor: ct.id === climbType ? ct.color : colors.bgElevated },
                      ]}
                    >
                      <Text style={[
                        styles.pillText,
                        { color: ct.id === climbType ? onColor(ct.color) : colors.textPrimary },
                      ]}>{ct.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                {/* Board: which board (kept for the session unless changed) + this problem's name */}
                {climbType === 'board' && !editProjectMode && (
                  <>
                  {boardName.trim() ? (
                    <View style={[styles.attemptsRow, { backgroundColor: colors.bgElevated, borderColor: 'transparent' }]}>
                      <Text style={{ color: colors.textMuted, fontFamily: FONTS.family.regular, fontSize: FONTS.sizes.sm, marginRight: SPACING.sm }}>Board</Text>
                      <Text style={{ flex: 1, marginRight: SPACING.md, color: colors.textPrimary, fontFamily: FONTS.family.semibold, fontSize: FONTS.sizes.md }} numberOfLines={1}>
                        {boardLabel(boardName, boardAngle)}
                      </Text>
                      <TouchableOpacity onPress={askBoardName} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                        <Text style={{ color: colors.accent, fontFamily: FONTS.family.semibold, fontSize: FONTS.sizes.sm }}>Change</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={askBoardName}
                      style={[styles.projectBtn, { borderColor: colors.accent, backgroundColor: colors.accent + '12' }]}
                    >
                      <Text style={[styles.projectBtnText, { color: colors.accent }]}>Name this board</Text>
                    </TouchableOpacity>
                  )}
                  </>
                )}
                </Section>
                <Divider />
                </>
                )}

                {/* Board problem name: always shown (even with Type folded), since it changes every climb */}
                {climbType === 'board' && !editProjectMode && (
                  <>
                    <Section id="problem" active={activeSection === 'problem'} onActivate={setActiveSection}>
                    <Text style={[styles.label, { color: colors.textPrimary }]}>Problem name</Text>
                    <TextInput
                      style={[styles.input, { backgroundColor: colors.bgElevated, borderColor: 'transparent', color: colors.textPrimary, fontFamily: FONTS.family.regular }]}
                      placeholder="Optional, e.g. Physical Graffiti"
                      placeholderTextColor={colors.textMuted}
                      value={routeName}
                      onChangeText={setRouteName}
                      returnKeyType="done"
                    />
                    </Section>
                    <Divider />
                  </>
                )}

                {!isTraining && (
                  <>
                    <Section id="grade" active={activeSection === 'grade'} onActivate={setActiveSection} activateOnTouch>
                    <Text style={[styles.label, { color: colors.textPrimary }]}>Grade</Text>
                    <GradePicker
                      gradeSystem={gradeSystem}
                      selected={grade}
                      onSystemChange={(sys) => { setGradeSystem(sys); setActiveSection('grade'); }}
                      onChange={(g) => { setGrade(g); setActiveSection('grade'); }}
                      isBoulder={climbType === 'boulder' || climbType === 'board'}
                      allowCustom={!isProject && !editProjectMode}
                      solidColor={CLIMB_TYPES.find(t => t.id === climbType)?.color ?? colors.accent}
                    />
                    </Section>
                    <Divider />
                  </>
                )}
              </>
            )}

            {/* Outcome — hidden for training only */}
            {!isTraining && (
              <>
                <Section id="outcome" active={activeSection === 'outcome'} onActivate={setActiveSection}>
                <Text style={[styles.label, { color: colors.textPrimary }]}>Outcome</Text>
                <View style={styles.row}>
                  {CLIMB_OUTCOMES
                    .filter(o => {
                      if (isProject) return o.id === 'attempt' || (o.id === 'hang' && ['top_rope', 'sport', 'trad'].includes(climbType));
                      return ['top_rope', 'sport', 'trad'].includes(climbType) || o.id !== 'hang';
                    })
                    .map(o => (
                      <Pill solid key={o.id} label={o.label} selected={outcome === o.id} color={o.color} onPress={() => setOutcome(o.id)} />
                    ))}
                </View>
                {(outcome === 'attempt' || outcome === 'send' || outcome === 'hang') && (
                  <View style={[styles.attemptsRow, { backgroundColor: colors.bgElevated, borderColor: 'transparent' }]}>
                    <Text style={[styles.attemptsLabel, { color: colors.textSecondary, fontFamily: FONTS.family.regular }]}>{outcome === 'hang' ? 'Hangs' : 'Attempts'}</Text>
                    <View style={styles.attemptsStepper}>
                      <TouchableOpacity style={[styles.stepBtn, { backgroundColor: colors.bgCard }]} onPress={() => setAttempts(String(Math.max(1, parseInt(attempts) - 1)))}>
                        <Text style={[styles.stepBtnText, { color: colors.textPrimary }]}>−</Text>
                      </TouchableOpacity>
                      <Text style={[styles.attemptsValue, { color: colors.textPrimary, fontFamily: FONTS.family.bold }]}>{attempts}</Text>
                      <TouchableOpacity style={[styles.stepBtn, { backgroundColor: colors.bgCard }]} onPress={() => setAttempts(String(parseInt(attempts) + 1))}>
                        <Text style={[styles.stepBtnText, { color: colors.textPrimary }]}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
                {/* Editing a climb: turn it into a project (asks for a name) */}
                {existingClimb && !editProjectMode && (
                  isProject ? (
                    <View style={[styles.attemptsRow, { backgroundColor: colors.accent + '12', borderColor: colors.accent }]}>
                      <View style={{ flex: 1, marginRight: SPACING.md, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Ionicons name="flag" size={14} color={colors.accent} />
                        <Text style={{ color: colors.textPrimary, fontFamily: FONTS.family.semibold, fontSize: FONTS.sizes.md, flexShrink: 1 }} numberOfLines={1}>
                          {currentProjectName || 'Project'}
                        </Text>
                      </View>
                      <TouchableOpacity onPress={() => setIsProject(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                        <Text style={{ color: colors.textMuted, fontFamily: FONTS.family.medium, fontSize: FONTS.sizes.sm }}>Remove</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={askProjectName}
                      style={[styles.projectBtn, { borderColor: colors.accent, backgroundColor: colors.accent + '12' }]}
                    >
                      <Ionicons name="flag" size={15} color={colors.accent} />
                      <Text style={[styles.projectBtnText, { color: colors.accent }]}>Make it a Project</Text>
                    </TouchableOpacity>
                  )
                )}
                </Section>
                <Divider />
              </>
            )}

            {/* Style — hidden for training */}
            {!isTraining && (
              <>
                <Section id="style" active={activeSection === 'style'} onActivate={setActiveSection}>
                <Text style={[styles.label, { color: colors.textPrimary }]}>Style</Text>
                <View style={styles.row}>
                  {CLIMB_STYLES.map(s => (
                    <Pill solid key={s.id} label={s.label} selected={selectedStyles.includes(s.id)} onPress={() => toggleStyle(s.id)} />
                  ))}
                </View>
                </Section>
                <Divider />
              </>
            )}

            {/* Hold color — indoor, non-training, non-board only */}
            {!isTraining && environment === 'indoor' && climbType !== 'board' && (
              <>
                <Section id="hold" active={activeSection === 'hold'} onActivate={setActiveSection}>
                <Text style={[styles.label, { color: colors.textPrimary }]}>Hold color</Text>
                <View style={styles.row}>
                  {HOLD_COLORS.map(c => {
                    const selected = holdColor === c.id;
                    return (
                      <TouchableOpacity
                        key={c.id}
                        onPress={() => setHoldColor(selected ? undefined : c.id)}
                        activeOpacity={0.7}
                        accessibilityRole="button"
                        accessibilityLabel={`${c.label} holds${selected ? ', selected' : ''}`}
                        style={[
                          styles.swatchWrap,
                          { borderColor: selected ? colors.textPrimary : 'transparent' },
                        ]}
                      >
                        <HoldColorDot colorId={c.id} size={32} />
                      </TouchableOpacity>
                    );
                  })}
                </View>
                </Section>
                <Divider />
              </>
            )}

            {/* Routine — only for hangboard/lift */}
            {isTraining && (
              <>
                <Section id="routine" active={activeSection === 'routine'} onActivate={setActiveSection}>
                <Text style={[styles.label, { color: colors.textPrimary }]}>Routine</Text>
                <TextInput
                  style={[styles.input, styles.inputMulti, { backgroundColor: colors.bgElevated, borderColor: 'transparent', color: colors.textPrimary, fontFamily: FONTS.family.regular }]}
                  placeholder="Sets, reps, hold types..."
                  placeholderTextColor={colors.textMuted}
                  value={routine}
                  onChangeText={setRoutine}
                  multiline
                  numberOfLines={4}
                />
                {/* Lift/hangboard: notes share the routine's box */}
                {isTraining && (
                  <>
                    <Text style={[styles.label, { color: colors.textPrimary, marginTop: SPACING.md }]}>Notes</Text>
                    <TextInput
                      style={[styles.input, styles.inputMulti, { backgroundColor: colors.bgElevated, borderColor: 'transparent', color: colors.textPrimary, fontFamily: FONTS.family.regular }]}
                      placeholder="How'd it go?"
                      placeholderTextColor={colors.textMuted}
                      value={notes}
                      onChangeText={setNotes}
                      multiline
                      numberOfLines={3}
                    />
                  </>
                )}
                </Section>
              </>
            )}

            {/* Notes, Location and Climbing with: separate sections in the same
                order as an open session. Location and friends live on the session,
                so they only show on its first climb. Lift/hangboard notes sit in the routine box. */}
            {!isTraining && (
            <Section id="notes" active={activeSection === 'notes'} onActivate={setActiveSection} onLayout={(e) => { detailsYRef.current = e.nativeEvent.layout.y; }}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Notes</Text>
            <View onLayout={(e) => { notesYRef.current = e.nativeEvent.layout.y; }}>
              <TextInput
                style={[styles.input, styles.inputMulti, { backgroundColor: colors.bgElevated, borderColor: 'transparent', color: colors.textPrimary, fontFamily: FONTS.family.regular }]}
                placeholder="How'd this climb go?"
                placeholderTextColor={colors.textMuted}
                value={notes}
                onChangeText={setNotes}
                multiline
                numberOfLines={3}
                onFocus={() => {
                  setTimeout(() => {
                    scrollRef.current?.scrollTo({ y: detailsYRef.current + notesYRef.current - 16, animated: true });
                  }, 320);
                }}
              />
            </View>
            </Section>
            )}

            {askLocation && (
              <>
                <Divider />
                <Section id="location" active={activeSection === 'location'} onActivate={setActiveSection}>
                <Text style={[styles.label, { color: colors.textPrimary }]}>Location</Text>
                {/* The picker brings its own bottom gap; trim it like the session screen does */}
                <View style={{ marginBottom: -SPACING.sm }}>
                  <LocationPicker filled value={location} onChange={setLocation} onOpenChange={open => { if (open) setActiveSection('location'); }} />
                </View>
                </Section>
              </>
            )}

            {askFriends && (
              <>
                <Divider />
                <Section id="friends" active={activeSection === 'friends'} onActivate={setActiveSection}>
                <Text style={[styles.label, { color: colors.textPrimary }]}>Climbing with</Text>
                <FriendPicker filled selected={friends} onChange={setFriends} onOpenChange={open => { if (open) setActiveSection('friends'); }} />
                </Section>
              </>
            )}

            {/* Media */}
            <Divider />
            <Section id="media" active={activeSection === 'media'} onActivate={setActiveSection}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Media</Text>
            {mediaItems.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: SPACING.md }}>
                {mediaItems.map((item, index) => (
                  <TouchableOpacity
                    key={index}
                    onLongPress={() => Alert.alert(...removeMediaPrompt(item.type), [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Remove', style: 'destructive', onPress: () => setMediaItems(prev => prev.filter((_, i) => i !== index)) },
                    ])}
                    activeOpacity={0.9}
                    delayLongPress={400}
                    style={{ marginRight: SPACING.sm }}
                  >
                    <MediaThumb uri={item.uri} type={item.type} style={styles.mediaThumbnail} />
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  style={[styles.mediaThumbnail, styles.mediaAddTile, { borderColor: colors.border, backgroundColor: colors.bgCard }]}
                  onPress={showMediaOptions}
                  activeOpacity={0.7}
                >
                  <Text style={{ fontSize: 30, color: colors.textMuted }}>+</Text>
                </TouchableOpacity>
              </ScrollView>
            ) : (
              <TouchableOpacity
                style={[styles.mediaBtn, { borderColor: colors.border, backgroundColor: colors.bgCard }]}
                onPress={showMediaOptions}
              >
                <Text style={[styles.mediaBtnText, { color: colors.textSecondary, fontFamily: FONTS.family.regular }]}>
                  + Add Photo or Video
                </Text>
              </TouchableOpacity>
            )}

            </Section>
            <View style={{ height: 40 }} />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>

      {/* Project name card — same look as the end-session "Before you wrap up" card */}
      {namePromptOpen && (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.namePromptBackdrop}>
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={() => { saveAfterNameRef.current = false; setNamePromptOpen(false); }} />
          <View style={[styles.namePromptCard, { backgroundColor: colors.bgCard }]}>
            <Text style={[styles.namePromptHeading, { color: colors.textPrimary }]}>{namePrompt === 'board' ? 'Which board?' : 'Name your project'}</Text>
            <Text style={[styles.namePromptSub, { color: colors.textMuted }]}>
              {namePrompt === 'board' ? "Used for every Board climb this session, unless you change it." : 'Give this climb a name to track it as a project.'}
            </Text>
            <View style={[styles.namePromptBox, { backgroundColor: colors.bg, borderColor: colors.border }]}>
              <Text style={[styles.promptLabel, { color: colors.textMuted, marginBottom: 0 }]}>{namePrompt === 'board' ? 'BOARD NAME' : 'PROJECT NAME'}</Text>
              <TextInput
                style={[styles.namePromptInput, { color: colors.textPrimary }]}
                defaultValue={promptNameValue.current}
                onChangeText={t => { promptNameValue.current = t; }}
                placeholder={namePrompt === 'board' ? 'e.g. Kilter, Moon, Tension' : 'e.g. The blue V5 in the cave'}
                placeholderTextColor={colors.textMuted}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={namePrompt === 'board' ? saveBoardName : saveProjectName}
              />
            </View>
            {namePrompt === 'board' && (
              <View style={[styles.namePromptBox, { backgroundColor: colors.bg, borderColor: colors.border }]}>
                <Text style={[styles.promptLabel, { color: colors.textMuted, marginBottom: 0 }]}>ANGLE (OPTIONAL)</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <TextInput
                    style={[styles.namePromptInput, { color: colors.textPrimary, minWidth: 40 }]}
                    defaultValue={promptAngleValue.current}
                    onChangeText={t => { promptAngleValue.current = t; }}
                    placeholder="40"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="number-pad"
                    maxLength={2}
                  />
                  <Text style={[styles.namePromptInput, { color: colors.textMuted }]}>°</Text>
                </View>
              </View>
            )}
            <View style={styles.namePromptActions}>
              <TouchableOpacity style={[styles.namePromptSecondary, { borderColor: colors.border }]} onPress={() => { saveAfterNameRef.current = false; setNamePromptOpen(false); }} activeOpacity={0.7}>
                <Text style={[styles.namePromptSecondaryText, { color: colors.textSecondary }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.namePromptPrimary, { backgroundColor: colors.accent }]} onPress={namePrompt === 'board' ? saveBoardName : saveProjectName} activeOpacity={0.8}>
                <Text style={styles.namePromptPrimaryText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: SPACING.lg, paddingTop: SPACING.lg, paddingBottom: SPACING.md, borderBottomWidth: 1 },
  roundBtn: {
    width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3,
  },
  headerTitle: { fontSize: FONTS.sizes.lg },
  scroll: { flex: 1 },
  scrollContent: { padding: SPACING.lg },
  // Fixed padding/border so highlighting a section doesn't shift anything
  section: {
    marginHorizontal: -SPACING.sm,
    paddingHorizontal: SPACING.sm - 1,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xs,
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: 14,
  },
  promptLabel: { fontSize: FONTS.sizes.xs, letterSpacing: 1.5, marginBottom: SPACING.md },
  label: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.bold, letterSpacing: -0.3, marginBottom: SPACING.md },
  row: { flexDirection: 'row', flexWrap: 'wrap' },
  projectBtn: { marginBottom: SPACING.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: SPACING.md, borderRadius: 10, borderWidth: 1, paddingVertical: SPACING.md },
  projectBtnText: { fontSize: FONTS.sizes.md, fontFamily: FONTS.family.semibold },
  // Project name card (matches the end-session prompt in app/sessions.tsx)
  namePromptBackdrop: { ...StyleSheet.absoluteFillObject, justifyContent: 'center', padding: SPACING.lg, backgroundColor: 'rgba(0,0,0,0.45)' },
  namePromptCard: { borderRadius: 16, padding: SPACING.lg, gap: SPACING.md },
  namePromptHeading: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.bold },
  namePromptSub: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular, marginTop: -SPACING.sm },
  namePromptBox: { borderRadius: 12, borderWidth: 1, padding: SPACING.lg, gap: SPACING.sm },
  namePromptInput: { fontSize: FONTS.sizes.lg, fontFamily: FONTS.family.semibold, padding: 0, margin: 0 },
  namePromptActions: { flexDirection: 'row', gap: SPACING.sm },
  namePromptSecondary: { flex: 1, borderRadius: 8, borderWidth: 1, paddingVertical: SPACING.md, alignItems: 'center' },
  namePromptSecondaryText: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.regular },
  namePromptPrimary: { flex: 1, borderRadius: 8, paddingVertical: SPACING.md, alignItems: 'center' },
  namePromptPrimaryText: { color: '#fff', fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.semibold },
  attemptsRow: { marginBottom: SPACING.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: SPACING.md, borderRadius: 10, borderWidth: 1, padding: SPACING.md },
  attemptsLabel: { fontSize: FONTS.sizes.md },
  attemptsStepper: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  stepBtn: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  stepBtnText: { fontSize: 20, lineHeight: 24 },
  attemptsValue: { fontSize: FONTS.sizes.xl, minWidth: 28, textAlign: 'center' },
  mediaBtn: { borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', padding: SPACING.xl, alignItems: 'center', marginBottom: SPACING.md },
  mediaBtnText: { fontSize: FONTS.sizes.md },
  mediaThumbnail: { width: 120, height: 120, borderRadius: 8, backgroundColor: '#222' },
  mediaAddTile: { borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  swatchWrap: { borderWidth: 3, borderRadius: 24, padding: 2, marginRight: SPACING.xs, marginBottom: SPACING.xs },
  pill: { borderWidth: 1, borderColor: 'transparent', borderRadius: 10, paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm, marginRight: SPACING.sm, marginBottom: SPACING.sm },
  pillText: { fontSize: FONTS.sizes.sm, fontFamily: FONTS.family.semibold, letterSpacing: 0.3 },
  setupSummaryPills: { flexDirection: 'row', flexWrap: 'wrap' },
  summaryPillInner: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  summaryPill: { marginBottom: SPACING.sm },
  input: { borderRadius: 10, borderWidth: 1, fontSize: FONTS.sizes.md, padding: SPACING.md, marginBottom: SPACING.md },
  // Starts at 80 and grows as you type more, rather than scrolling inside a fixed box
  inputMulti: { minHeight: 80, textAlignVertical: 'top' },
});
