package com.nara.dragonmine.v2;

import android.content.Context;
import android.database.sqlite.SQLiteDatabase;
import android.graphics.BitmapFactory;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

public class ApkgBuilder {
    private static final long DECK_ID = 1734620001001L;
    private static final long MODEL_CLOZE_ID = 1734620002001L;
    private static final long MODEL_DYN_ID = 1734620003001L;
    private static final long DECK_READING_ID = 1734620001002L;
    private static final long DECK_LISTENING_ID = 1734620001003L;
    private static final long DECK_SPEAKING_ID = 1734620001004L;
    private static final long MODEL_READING_ID = 1734620002002L;
    private static final long MODEL_LISTENING_ID = 1734620002003L;
    private static final long MODEL_SPEAKING_ID = 1734620002004L;
    private static final long DCONF_READING_ID = 1734620004002L;
    private static final long DCONF_LISTENING_ID = 1734620004003L;
    private static final long DCONF_SPEAKING_ID = 1734620004004L;
    private static final String DECK_READING_NAME = "1. Chinese Reading";
    private static final String DECK_LISTENING_NAME = "2. Chinese Listening";
    private static final String DECK_SPEAKING_NAME = "3. Chinese Speaking";
    private static final String DEFAULT_DCONF_JSON = "{\"1\":{\"id\":1,\"name\":\"Default\",\"mod\":0,\"usn\":0,\"maxTaken\":60,\"autoplay\":true,\"timer\":0,\"replayq\":true,\"new\":{\"bury\":true,\"delays\":[1,10],\"initialFactor\":2500,\"ints\":[1,4,7],\"order\":1,\"perDay\":20},\"rev\":{\"bury\":true,\"ease4\":1.3,\"fuzz\":0.05,\"ivlFct\":1,\"maxIvl\":36500,\"minSpace\":1,\"perDay\":200},\"lapse\":{\"delays\":[10],\"leechAction\":0,\"leechFails\":8,\"minInt\":1,\"mult\":0}}}";
    private static final String SEP = "\u001f";
    private static final Pattern SAFE_TAG = Pattern.compile("<span class=\"(?:blank|t[0-4](?: py-cloze)?|py-cloze(?: t[0-4])?)\">|<span style=\"color:#e2c685;text-decoration:underline\">|</span>|<br\\s*/?>");
    private static final Pattern CLOZE_PATTERN = Pattern.compile("\\{\\{c([1-9][0-9]{0,2})::([^:}][^}]*)\\}\\}");
    private static final Pattern EDGE_PUNCT_PATTERN = Pattern.compile("^[\\p{P}\\s]+|[\\p{P}\\s]+$");
    private static final Pattern EDGE_UNICODE_WS_PATTERN = Pattern.compile("^[\\s\\u00A0\\u200B\\u3000\\uFEFF]+|[\\s\\u00A0\\u200B\\u3000\\uFEFF]+$");

    private static String stripUnicodeWs(String s) {
        if (s == null || s.isEmpty()) return "";
        return EDGE_UNICODE_WS_PATTERN.matcher(s).replaceAll("");
    }

    static String normalizeSourceType(String s) {
        if (s == null || s.isEmpty()) return "";
        String norm = Normalizer.normalize(s, Normalizer.Form.NFKC);
        StringBuilder sb = new StringBuilder(norm.length());
        for (int i = 0; i < norm.length(); ) {
            int cp = norm.codePointAt(i);
            i += Character.charCount(cp);
            if (Character.isWhitespace(cp)
                || Character.isSpaceChar(cp)
                || Character.getType(cp) == Character.FORMAT
                || Character.isISOControl(cp)) {
                continue;
            }
            sb.appendCodePoint(cp);
        }
        return sb.toString().toLowerCase(Locale.ROOT);
    }

    static boolean isAllowedSpeakingSource(Object raw) {
        if (!(raw instanceof String)) return false;
        String norm = normalizeSourceType((String) raw);
        return norm.isEmpty() || "native".equals(norm);
    }

    private static String optStr(JSONObject o, String k, String def) {
        if (o == null || !o.has(k) || o.isNull(k)) {
            return def;
        }
        return o.optString(k, def);
    }
    private static final Object MEDIA_LOCK = new Object();
    private static final Pattern MEDIA_REF_PATTERN = Pattern.compile("^media:([0-9a-f]{64}\\.(jpg|png|webp|gif))$");
    private static final Pattern MEDIA_FILE_PATTERN = Pattern.compile("^dm_([0-9a-f]{64}\\.(jpg|png|webp|gif))$");
    private static final Pattern MEDIA_TMP_PATTERN = Pattern.compile("^dm_med_[0-9A-Za-z_-]+\\.tmp$");
    private static final long MEDIA_PRUNE_GRACE_MS = 60_000L;
    private static final long MEDIA_TMP_PRUNE_MS = 3_600_000L;
    private static final int MAX_MEDIA_DATA_URL_LEN = 11_000_000;
    private static final long MAX_MEDIA_BYTES = 10_000_000L;
    private static final long MAX_MEDIA_PIXELS = 32_000_000L;

    public static File build(Context ctx, String payloadJson) throws Exception {
        if (payloadJson == null || payloadJson.length() > 33554432) {
            throw new IllegalArgumentException("Export too large");
        }
        JSONObject payload = new JSONObject(payloadJson);
        String deckName = optStr(payload, "deckName", "DragonMine Chinese");
        String mode = optStr(payload, "mode", "separate");
        boolean includeTts = payload.optBoolean("includeTts", true);
        boolean storyContext = payload.optBoolean("storyContext", false);
        LinkedHashSet<String> reqDecks = parseRequestedDecks(payload);
        JSONArray cards = payload.getJSONArray("cards");

        File exportsDir = new File(ctx.getFilesDir(), "exports");
        if (!exportsDir.isDirectory() && !exportsDir.mkdirs()) {
            throw new IOException("Export folder unavailable");
        }
        pruneExports(exportsDir);

        File workDir = File.createTempFile("apkg_work_", ".tmp", ctx.getCacheDir());
        if (!workDir.delete() || !workDir.mkdir()) {
            throw new IOException("Cannot allocate export work folder");
        }

        File partial = null;
        File dbFile = new File(workDir, "collection.anki2");
        long nowSec = System.currentTimeMillis() / 1000L;
        long nowMs = System.currentTimeMillis();
        SQLiteDatabase db = null;
        try {
            db = SQLiteDatabase.openOrCreateDatabase(dbFile, null);
            createSchema(db);

            ExportState state = new ExportState(ctx, workDir, db, nowSec, nowMs);

            if (reqDecks == null) {
                for (int i = 0; i < cards.length(); i++) {
                    JSONObject card = cards.getJSONObject(i);
                    emitLegacyCard(state, card, mode, includeTts, storyContext, false);
                }
                insertCol(db, deckName, nowSec, nowMs, state.dueCounter);
            } else {
                boolean wantReqReading = reqDecks.contains("reading");
                boolean wantReqListening = reqDecks.contains("listening");
                boolean wantReqSpeaking = reqDecks.contains("speaking");
                boolean wantReqLegacy = reqDecks.contains("legacy");

                for (int i = 0; i < cards.length(); i++) {
                    JSONObject card = cards.getJSONObject(i);
                    String cardId = card.getString("id");
                    JSONArray sentences = card.optJSONArray("sentences");
                    if (sentences == null || sentences.length() == 0) continue;

                    LinkedHashSet<String> cardTargets = parseCardTargetDecks(card);
                    boolean toReading = wantReqReading && (cardTargets == null || cardTargets.contains("reading"));
                    boolean toListening = wantReqListening && (cardTargets == null || cardTargets.contains("listening"));
                    boolean toSpeaking = wantReqSpeaking && (cardTargets == null || cardTargets.contains("speaking"));
                    boolean toLegacy = wantReqLegacy && (cardTargets == null || cardTargets.contains("legacy"));
                    if (!toReading && !toListening && !toSpeaking && !toLegacy) continue;

                    CardMediaHolder media = new CardMediaHolder(card);

                    if (toReading) {
                        emitReadingCard(state, card, cardId, sentences);
                    }
                    if (toListening) {
                        emitListeningCard(state, cardId, sentences);
                    }
                    if (toSpeaking) {
                        emitSpeakingCard(state, card, cardId, sentences, media, includeTts);
                    }
                    if (toLegacy) {
                        emitLegacyCardMulti(state, card, cardId, sentences, mode, includeTts, storyContext, media);
                    }
                }
                if (state.totalMultiDeckNotes() == 0) {
                    throw new IllegalArgumentException("No eligible cards for selected deck(s)");
                }
                insertMultiDeckCol(db, deckName, mode, nowSec, nowMs, state);
            }
            db.close();

            File mediaJsonFile = new File(workDir, "media");
            try (FileOutputStream fos = new FileOutputStream(mediaJsonFile)) {
                fos.write(state.mediaMap.toString().getBytes(StandardCharsets.UTF_8));
            }

            String outName = "DragonMine_" + nowMs + "_" + UUID.randomUUID() + ".apkg";
            partial = File.createTempFile("dm_", ".partial", exportsDir);
            File outApkg = new File(exportsDir, outName);
            try (ZipOutputStream zos = new ZipOutputStream(new FileOutputStream(partial))) {
                addToZip(zos, dbFile, "collection.anki2");
                addToZip(zos, mediaJsonFile, "media");
                for (File mf : state.mediaFiles) {
                    addToZip(zos, mf, mf.getName());
                }
            }
            if (!partial.renameTo(outApkg)) {
                throw new IOException("Cannot finalize package");
            }
            return outApkg;
        } finally {
            if (db != null && db.isOpen()) {
                try { db.close(); } catch (Exception ignored) {}
            }
            if (partial != null) {
                partial.delete();
            }
            deleteRecursive(workDir);
        }
    }

    private static final class ExportState {
        final Context ctx;
        final File workDir;
        final SQLiteDatabase db;
        final long nowSec;
        final long nowMs;
        final JSONObject mediaMap = new JSONObject();
        final List<File> mediaFiles = new ArrayList<>();
        final HashSet<String> seenGuids = new HashSet<>();
        long noteSeq = 0;
        long cardSeq = 0;
        int dueCounter = 1;
        int readingNotes = 0;
        int listeningNotes = 0;
        int speakingNotes = 0;
        int legacyNotes = 0;

        ExportState(Context ctx, File workDir, SQLiteDatabase db, long nowSec, long nowMs) {
            this.ctx = ctx;
            this.workDir = workDir;
            this.db = db;
            this.nowSec = nowSec;
            this.nowMs = nowMs;
        }

        int totalMultiDeckNotes() {
            return readingNotes + listeningNotes + speakingNotes + legacyNotes;
        }

        void recordUniqueGuid(String noteGuid, String cardId, String sentId) {
            if (!seenGuids.add(noteGuid)) {
                throw new IllegalArgumentException("Duplicate note ID in export payload: " + cardId + (sentId.isEmpty() ? "" : "/" + sentId));
            }
        }
    }

    private static final class CardMediaHolder {
        private final JSONObject card;
        private boolean loaded = false;
        String imgTag = "";
        String backImgTag = "";

        CardMediaHolder(JSONObject card) {
            this.card = card;
        }

        void ensureLoaded(ExportState state) throws Exception {
            if (loaded) return;
            String imgDataUrl = card.isNull("image") ? "" : card.optString("image", "");
            imgTag = addImage(state.ctx, imgDataUrl, state.workDir, state.mediaMap, state.mediaFiles);
            String backImgDataUrl = card.isNull("backImage") ? "" : card.optString("backImage", "");
            backImgTag = (backImgDataUrl.isEmpty() || backImgDataUrl.equals(imgDataUrl))
                ? imgTag
                : addImage(state.ctx, backImgDataUrl, state.workDir, state.mediaMap, state.mediaFiles);
            loaded = true;
        }
    }

    private static LinkedHashSet<String> parseRequestedDecks(JSONObject payload) throws Exception {
        if (!payload.has("decks") || payload.isNull("decks")) {
            return null;
        }
        Object raw = payload.opt("decks");
        if (!(raw instanceof JSONArray)) {
            throw new IllegalArgumentException("Invalid decks list in export payload");
        }
        JSONArray arr = (JSONArray) raw;
        if (arr.length() == 0) {
            return null;
        }
        LinkedHashSet<String> out = new LinkedHashSet<>();
        for (int i = 0; i < arr.length(); i++) {
            if (arr.isNull(i)) {
                throw new IllegalArgumentException("Invalid deck name in export payload");
            }
            Object item = arr.opt(i);
            if (!(item instanceof String)) {
                throw new IllegalArgumentException("Invalid deck name in export payload");
            }
            String name = ((String) item).trim().toLowerCase(Locale.ROOT);
            if (!"reading".equals(name) && !"listening".equals(name) && !"speaking".equals(name) && !"legacy".equals(name)) {
                throw new IllegalArgumentException("Unknown export deck: " + name);
            }
            out.add(name);
        }
        return out;
    }

    private static LinkedHashSet<String> parseCardTargetDecks(JSONObject card) {
        if (card == null || !card.has("targetDecks") || card.isNull("targetDecks")) {
            return null;
        }
        Object raw = card.opt("targetDecks");
        if (!(raw instanceof JSONArray)) {
            return new LinkedHashSet<>();
        }
        JSONArray arr = (JSONArray) raw;
        if (arr.length() == 0) {
            return null;
        }
        // Non-empty targetDecks with only unrecognized values returns an empty set (fail-closed routing).
        LinkedHashSet<String> out = new LinkedHashSet<>();
        for (int i = 0; i < arr.length(); i++) {
            if (arr.isNull(i)) continue;
            Object item = arr.opt(i);
            if (!(item instanceof String)) continue;
            String name = ((String) item).trim().toLowerCase(Locale.ROOT);
            if ("reading".equals(name) || "listening".equals(name) || "speaking".equals(name) || "legacy".equals(name)) {
                out.add(name);
            }
        }
        return out;
    }

    static String stripClozeMarkup(String s) {
        if (s == null || s.isEmpty()) return "";
        String cur = s.replace(SEP, " ").replace("\r\n", " ").replace('\r', ' ').replace('\n', ' ');
        for (int pass = 0; pass < 10; pass++) {
            if (cur.indexOf("{{c") < 0) break;
            String next = stripClozePass(cur);
            if (next.equals(cur)) break;
            cur = next;
        }
        return cur.trim();
    }

    private static String stripClozePass(String s) {
        int len = s.length();
        StringBuilder out = new StringBuilder(len);
        int i = 0;
        while (i < len) {
            if (i + 5 < len && s.charAt(i) == '{' && s.charAt(i + 1) == '{' && s.charAt(i + 2) == 'c') {
                char d0 = s.charAt(i + 3);
                if (d0 >= '1' && d0 <= '9') {
                    int p = i + 4;
                    while (p < len && p < i + 6 && s.charAt(p) >= '0' && s.charAt(p) <= '9') {
                        p++;
                    }
                    if (p + 1 < len && s.charAt(p) == ':' && s.charAt(p + 1) == ':') {
                        int bodyStart = p + 2;
                        int closeIdx = -1;
                        int sepIdx = -1;
                        int braceDepth = 0;
                        int j = bodyStart;
                        while (j < len) {
                            char ch = s.charAt(j);
                            if (ch == '{') {
                                braceDepth++;
                                j++;
                            } else if (ch == '}') {
                                if (braceDepth == 0 && j + 1 < len && s.charAt(j + 1) == '}') {
                                    closeIdx = j;
                                    break;
                                }
                                if (braceDepth > 0) {
                                    braceDepth--;
                                }
                                j++;
                            } else if (ch == ':' && braceDepth == 0 && sepIdx < 0 && j + 1 < len && s.charAt(j + 1) == ':') {
                                sepIdx = j;
                                j += 2;
                            } else {
                                j++;
                            }
                        }
                        if (closeIdx >= 0) {
                            int ansEnd = sepIdx >= 0 ? sepIdx : closeIdx;
                            out.append(s.substring(bodyStart, ansEnd).trim());
                            i = closeIdx + 2;
                            continue;
                        }
                    }
                }
            }
            out.append(s.charAt(i));
            i++;
        }
        return out.toString();
    }

    private static void emitReadingCard(ExportState state, JSONObject card, String cardId, JSONArray sentences) throws Exception {
        List<String> lines = new ArrayList<>();
        for (int s = 0; s < sentences.length(); s++) {
            JSONObject sent = sentences.getJSONObject(s);
            String rawPlain = sent.isNull("plain") ? "" : sent.optString("plain", "");
            String line = stripClozeMarkup(rawPlain);
            if (line.isEmpty()) {
                String rawCloze = sent.isNull("ankiCloze") ? "" : sent.optString("ankiCloze", "");
                line = stripClozeMarkup(rawCloze);
            }
            if (!line.isEmpty()) {
                lines.add(line);
            }
        }
        if (lines.isEmpty()) return;

        StringBuilder sentSb = new StringBuilder();
        for (int i = 0; i < lines.size(); i++) {
            if (i > 0) sentSb.append("<br>");
            sentSb.append(escHtml(lines.get(i)));
        }

        String rawMeaning = card.isNull("meaning") ? "" : card.optString("meaning", "").replace("\r\n", "\n").replace("\r", "\n").trim();
        String meaning;
        if (!rawMeaning.isEmpty()) {
            meaning = escHtml(rawMeaning);
        } else {
            LinkedHashSet<String> hints = new LinkedHashSet<>();
            for (int s = 0; s < sentences.length(); s++) {
                JSONObject sent = sentences.getJSONObject(s);
                String h = sent.isNull("hint") ? "" : sent.optString("hint", "").replace(SEP, " ").replace("\r\n", " ").replace('\r', ' ').replace('\n', ' ').trim();
                if (!h.isEmpty()) {
                    hints.add(h);
                }
            }
            StringBuilder hintSb = new StringBuilder();
            int idx = 0;
            for (String h : hints) {
                if (idx++ > 0) hintSb.append("; ");
                hintSb.append(h);
            }
            meaning = escHtml(hintSb.toString());
        }

        String noteGuid = guid("reading", cardId, "");
        state.recordUniqueGuid(noteGuid, cardId, "");
        long nid = state.nowMs + state.noteSeq++;
        String flds = sentSb.toString() + SEP + meaning;
        insertNote(state.db, nid, noteGuid, MODEL_READING_ID, state.nowSec, " dragonmine reading ", flds, lines.get(0));
        insertCard(state.db, state.nowMs + state.cardSeq++, nid, DECK_READING_ID, 0, state.nowSec, state.dueCounter++);
        state.readingNotes++;
    }

    private static void emitListeningCard(ExportState state, String cardId, JSONArray sentences) throws Exception {
        for (int s = 0; s < sentences.length(); s++) {
            JSONObject sent = sentences.getJSONObject(s);
            String rawPlain = sent.isNull("plain") ? "" : sent.optString("plain", "");
            String line = stripClozeMarkup(rawPlain);
            if (line.isEmpty()) {
                String rawCloze = sent.isNull("ankiCloze") ? "" : sent.optString("ankiCloze", "");
                line = stripClozeMarkup(rawCloze);
            }
            if (line.isEmpty()) continue;

            String sentId = sent.isNull("id") ? "" : sent.optString("id", "").trim();
            if (sentId.isEmpty()) {
                throw new IllegalArgumentException("A sentence is missing its ID");
            }
            String noteGuid = guid("listening", cardId, sentId);
            state.recordUniqueGuid(noteGuid, cardId, sentId);
            long nid = state.nowMs + state.noteSeq++;
            insertNote(state.db, nid, noteGuid, MODEL_LISTENING_ID, state.nowSec, " dragonmine listening ", escHtml(line), line);
            insertCard(state.db, state.nowMs + state.cardSeq++, nid, DECK_LISTENING_ID, 0, state.nowSec, state.dueCounter++);
            state.listeningNotes++;
        }
    }

    private static void emitSpeakingCard(ExportState state, JSONObject card, String cardId, JSONArray sentences, CardMediaHolder media, boolean includeTts) throws Exception {
        if (card == null) return;
        Object rawCardSource = (card.has("sourceType") && !card.isNull("sourceType")) ? card.opt("sourceType") : "native";
        if (!isAllowedSpeakingSource(rawCardSource)) {
            return;
        }
        for (int s = 0; s < sentences.length(); s++) {
            JSONObject sent = sentences.getJSONObject(s);
            Object rawSentSource = (sent.has("sourceType") && !sent.isNull("sourceType")) ? sent.opt("sourceType") : "";
            if (!isAllowedSpeakingSource(rawSentSource)) {
                continue;
            }
            String rawAnkiCloze = sent.isNull("ankiCloze") ? "" : sent.optString("ankiCloze", "");
            String clozeText = escHtml(rawAnkiCloze);
            TreeSet<Integer> ords = clozeOrdinals(clozeText);
            if (ords.isEmpty()) {
                continue;
            }
            String rawPlain = sent.isNull("plain") ? "" : sent.optString("plain", "");
            String plain = stripClozeMarkup(rawPlain);
            String ttsPlain = plain.isEmpty() ? stripClozeMarkup(rawAnkiCloze) : plain;
            if (ttsPlain.isEmpty()) {
                continue;
            }
            String sentId = sent.isNull("id") ? "" : sent.optString("id", "").trim();
            if (sentId.isEmpty()) {
                throw new IllegalArgumentException("A sentence is missing its ID");
            }
            String noteGuid = guid("speaking", cardId, sentId);
            state.recordUniqueGuid(noteGuid, cardId, sentId);
            media.ensureLoaded(state);

            long nid = state.nowMs + state.noteSeq++;
            String flds = clozeText + SEP
                + (includeTts ? escHtml(ttsPlain) : "") + SEP
                + media.imgTag + SEP
                + media.backImgTag;
            insertNote(state.db, nid, noteGuid, MODEL_SPEAKING_ID, state.nowSec, " dragonmine speaking ", flds, ttsPlain);
            for (int ord : ords) {
                insertCard(state.db, state.nowMs + state.cardSeq++, nid, DECK_SPEAKING_ID, ord, state.nowSec, state.dueCounter++);
            }
            state.speakingNotes++;
        }
    }

    private static void emitLegacyCard(ExportState state, JSONObject card, String mode, boolean includeTts, boolean storyContext, boolean skipMissingCloze) throws Exception {
        String cardId = card.getString("id");
        CardMediaHolder media = new CardMediaHolder(card);
        JSONArray sentences = card.optJSONArray("sentences");
        if (sentences == null || sentences.length() == 0) return;
        emitLegacyCore(state, card, cardId, sentences, mode, includeTts, storyContext, media, skipMissingCloze, true);
    }

    private static void emitLegacyCardMulti(ExportState state, JSONObject card, String cardId, JSONArray sentences, String mode, boolean includeTts, boolean storyContext, CardMediaHolder media) throws Exception {
        emitLegacyCore(state, card, cardId, sentences, mode, includeTts, storyContext, media, true, true);
    }

    private static void emitLegacyCore(ExportState state, JSONObject card, String cardId, JSONArray sentences, String mode, boolean includeTts, boolean storyContext, CardMediaHolder media, boolean skipMissingCloze, boolean checkDupGuid) throws Exception {
        String meaning = escHtml(optStr(card, "meaning", ""));
        String hmm = escHtml(optStr(card, "hmm", ""));

        if ("dynamic".equals(mode)) {
            JSONObject firstPlainSent = null;
            String firstPlain = "";
            for (int s = 0; s < sentences.length(); s++) {
                JSONObject cand = sentences.getJSONObject(s);
                String candPlain = cand.isNull("plain") ? "" : stripUnicodeWs(cand.optString("plain", ""));
                if (!candPlain.isEmpty()) {
                    firstPlainSent = cand;
                    firstPlain = optStr(cand, "plain", "");
                    break;
                }
            }
            if (firstPlainSent == null) {
                return;
            }
            String noteGuid = guid("dynamic", cardId, "");
            if (checkDupGuid) {
                state.recordUniqueGuid(noteGuid, cardId, "");
            }
            media.ensureLoaded(state);
            String ttsStr = includeTts ? escHtml(firstPlain) : "";
            String targetWord = includeTts ? (firstPlainSent.isNull("targetWord") ? "" : firstPlainSent.optString("targetWord", "")) : "";
            String flds = escHtml(safeSentences(sentences).toString()) + SEP
                + media.imgTag + SEP
                + meaning + SEP
                + hmm + SEP
                + ttsStr + SEP
                + media.backImgTag + SEP
                + escHtml(targetWord);
            long nid = state.nowMs + state.noteSeq++;
            String sfld = firstPlain;
            insertNote(state.db, nid, noteGuid, MODEL_DYN_ID, state.nowSec, flds, sfld);
            insertCard(state.db, state.nowMs + state.cardSeq++, nid, DECK_ID, 0, state.nowSec, state.dueCounter++);
            state.legacyNotes++;
        } else {
            for (int s = 0; s < sentences.length(); s++) {
                JSONObject sent = sentences.getJSONObject(s);
                String rawAnkiCloze = optStr(sent, "ankiCloze", "");
                String clozeText = escHtml(rawAnkiCloze);
                TreeSet<Integer> ords = clozeOrdinals(clozeText);
                if (skipMissingCloze && ords.isEmpty()) {
                    continue;
                }
                String plain = optStr(sent, "plain", "").trim();
                String targetWord = optStr(sent, "targetWord", "").trim();
                String rawCtx = card.isNull("contextMode") ? "" : card.optString("contextMode", "").trim();
                String contextMode = ("off".equals(rawCtx) || "front".equals(rawCtx) || "back".equals(rawCtx))
                    ? rawCtx
                    : (storyContext ? "front" : "off");
                String backContext = "";

                if (!"off".equals(contextMode) && sentences.length() > 1) {
                    LinkedHashSet<String> others = new LinkedHashSet<>();
                    for (int k = 0; k < sentences.length(); k++) {
                        String other = optStr(sentences.getJSONObject(k), "plain", "").trim();
                        if (!other.isEmpty() && !other.equals(plain)) {
                            others.add(other);
                        }
                    }
                    if (!others.isEmpty()) {
                        Pattern maskPattern = "front".equals(contextMode)
                            ? buildMaskPattern(targetWord, rawAnkiCloze)
                            : null;
                        StringBuilder ctxSb = new StringBuilder("<div style='font-size:15px;color:#8fa699;margin-top:8px;line-height:1.45'>");
                        int idx = 0;
                        for (String other : others) {
                            if (idx++ > 0) ctxSb.append("<br>");
                            String line = other;
                            if (maskPattern != null) {
                                line = maskPattern.matcher(line).replaceAll(Matcher.quoteReplacement("[...]"));
                            }
                            ctxSb.append(escHtml(line).replace("{", "&#123;").replace("}", "&#125;"));
                        }
                        ctxSb.append("</div>");
                        if ("back".equals(contextMode)) {
                            backContext = ctxSb.toString();
                        } else {
                            clozeText = clozeText + ctxSb.toString();
                        }
                    }
                }

                if (ords.isEmpty()) {
                    throw new IllegalArgumentException("A sentence is missing its cloze: " + plain);
                }
                String sentId;
                if (skipMissingCloze) {
                    sentId = sent.isNull("id") ? "" : sent.optString("id", "").trim();
                    if (sentId.isEmpty()) {
                        throw new IllegalArgumentException("A sentence is missing its ID");
                    }
                } else {
                    sentId = sent.getString("id");
                }
                String noteGuid = guid("cloze", cardId, sentId);
                if (checkDupGuid) {
                    state.recordUniqueGuid(noteGuid, cardId, sentId);
                }
                media.ensureLoaded(state);

                String pinyinHtml = safeMarkup(optStr(sent, "pinyinHtml", escHtml(optStr(sent, "pinyin", ""))));
                String ttsStr = includeTts ? escHtml(plain) : "";
                String wordTts = includeTts ? targetWord : "";
                String lineHint = optStr(sent, "hint", "").trim();
                String effMeaning = lineHint.isEmpty() ? meaning : escHtml(lineHint);
                String flds = clozeText + SEP
                    + media.imgTag + SEP
                    + pinyinHtml + SEP
                    + effMeaning + SEP
                    + hmm + SEP
                    + ttsStr + SEP
                    + media.backImgTag + SEP
                    + escHtml(targetWord) + SEP
                    + escHtml(wordTts) + SEP
                    + backContext;

                long nid = state.nowMs + state.noteSeq++;
                insertNote(state.db, nid, noteGuid, MODEL_CLOZE_ID, state.nowSec, flds, plain);
                for (int ord : ords) {
                    insertCard(state.db, state.nowMs + state.cardSeq++, nid, DECK_ID, ord, state.nowSec, state.dueCounter++);
                }
                state.legacyNotes++;
            }
        }
    }

    static File getMediaDir(Context ctx) {
        return new File(ctx.getFilesDir(), "media");
    }

    static File resolveMediaFile(Context ctx, String refOrName) {
        if (ctx == null || refOrName == null) return null;
        String diskName;
        Matcher rm = MEDIA_REF_PATTERN.matcher(refOrName);
        if (rm.matches()) {
            diskName = "dm_" + rm.group(1);
        } else if (MEDIA_FILE_PATTERN.matcher(refOrName).matches()) {
            diskName = refOrName;
        } else {
            return null;
        }
        try {
            File dir = getMediaDir(ctx);
            String dirCanon = dir.getCanonicalPath();
            File target = new File(dir, diskName);
            String targetCanon = target.getCanonicalPath();
            if (!targetCanon.startsWith(dirCanon + File.separator)) {
                return null;
            }
            return target;
        } catch (IOException e) {
            return null;
        }
    }

    static String mimeForMediaExt(String name) {
        if (name == null) return null;
        if (name.endsWith(".jpg")) return "image/jpeg";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".webp")) return "image/webp";
        if (name.endsWith(".gif")) return "image/gif";
        return null;
    }

    static FileInputStream openMediaInputStream(Context ctx, String refOrName) {
        synchronized (MEDIA_LOCK) {
            File f = resolveMediaFile(ctx, refOrName);
            if (f == null || !f.isFile() || f.length() <= 0) {
                return null;
            }
            try {
                return new FileInputStream(f);
            } catch (IOException e) {
                return null;
            }
        }
    }

    static String[] saveMediaFromDataUrl(Context ctx, String dataUrl) throws Exception {
        if (ctx == null) {
            throw new IllegalArgumentException("Missing context");
        }
        if (dataUrl == null || dataUrl.isEmpty()) {
            throw new IllegalArgumentException("Empty image data");
        }
        int comma = dataUrl.indexOf(',');
        if (comma < 0 || comma > 40 || dataUrl.length() > MAX_MEDIA_DATA_URL_LEN) {
            throw new IllegalArgumentException("Image exceeds limits or has an invalid header");
        }
        String header = dataUrl.substring(0, comma).replace("image/jpg;", "image/jpeg;");
        if (!header.matches("data:image/(jpeg|png|webp|gif);base64")) {
            throw new IllegalArgumentException("Unsupported image format");
        }
        String expectedMime = header.substring(5, header.length() - 7);
        byte[] bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
        if (bytes.length == 0 || bytes.length > MAX_MEDIA_BYTES) {
            throw new IllegalArgumentException("Invalid image size");
        }
        String ext = validateImageBytes(bytes, expectedMime);
        String name = sha256Hex(bytes) + "." + ext;
        String ref = "media:" + name;
        String diskName = "dm_" + name;

        synchronized (MEDIA_LOCK) {
            File dir = getMediaDir(ctx);
            if (!dir.isDirectory() && !dir.mkdirs()) {
                throw new IOException("Cannot create media directory");
            }
            File target = resolveMediaFile(ctx, diskName);
            if (target == null) {
                throw new IOException("Invalid media target path");
            }
            if (target.isFile() && target.length() > 0) {
                target.setLastModified(System.currentTimeMillis());
                return new String[]{ ref, String.valueOf(target.length()) };
            }
            File tmp = File.createTempFile("dm_med_", ".tmp", dir);
            boolean renamed = false;
            try {
                try (FileOutputStream fos = new FileOutputStream(tmp)) {
                    fos.write(bytes);
                    fos.flush();
                }
                if (target.exists() && target.length() == 0) {
                    target.delete();
                }
                if (tmp.renameTo(target)) {
                    renamed = true;
                } else if (target.isFile() && target.length() > 0) {
                    target.setLastModified(System.currentTimeMillis());
                    return new String[]{ ref, String.valueOf(target.length()) };
                } else {
                    throw new IOException("Cannot finalize media file");
                }
            } finally {
                if (!renamed) {
                    tmp.delete();
                }
            }
            return new String[]{ ref, String.valueOf(bytes.length) };
        }
    }

    static int pruneUnusedMedia(Context ctx, String keepJsonArray) {
        if (ctx == null || keepJsonArray == null || keepJsonArray.isEmpty() || keepJsonArray.length() > 16_000_000) {
            return 0;
        }
        HashSet<String> keepDiskNames = new HashSet<>();
        try {
            JSONArray arr = new JSONArray(keepJsonArray);
            for (int i = 0; i < arr.length(); i++) {
                if (arr.isNull(i)) continue;
                Object item = arr.opt(i);
                if (!(item instanceof String)) continue;
                String val = (String) item;
                Matcher rm = MEDIA_REF_PATTERN.matcher(val);
                if (rm.matches()) {
                    keepDiskNames.add("dm_" + rm.group(1));
                } else if (MEDIA_FILE_PATTERN.matcher(val).matches()) {
                    keepDiskNames.add(val);
                }
            }
        } catch (Exception e) {
            return 0;
        }
        int deleted = 0;
        long now = System.currentTimeMillis();
        synchronized (MEDIA_LOCK) {
            File dir = getMediaDir(ctx);
            if (!dir.isDirectory()) return 0;
            File[] files = dir.listFiles();
            if (files == null) return 0;
            String dirCanon;
            try {
                dirCanon = dir.getCanonicalPath() + File.separator;
            } catch (IOException e) {
                return 0;
            }
            for (File f : files) {
                if (!f.isFile()) continue;
                String fname = f.getName();
                if (MEDIA_TMP_PATTERN.matcher(fname).matches()) {
                    if (now - f.lastModified() <= MEDIA_TMP_PRUNE_MS) continue;
                    try {
                        if (!f.getCanonicalPath().startsWith(dirCanon)) continue;
                    } catch (IOException e) {
                        continue;
                    }
                    if (f.delete()) {
                        deleted++;
                    }
                    continue;
                }
                if (!MEDIA_FILE_PATTERN.matcher(fname).matches()) continue;
                if (keepDiskNames.contains(fname)) continue;
                if (now - f.lastModified() <= MEDIA_PRUNE_GRACE_MS) continue;
                try {
                    if (!f.getCanonicalPath().startsWith(dirCanon)) continue;
                } catch (IOException e) {
                    continue;
                }
                if (f.delete()) {
                    deleted++;
                }
            }
        }
        return deleted;
    }

    static long getMediaSize(Context ctx, String refOrName) {
        synchronized (MEDIA_LOCK) {
            File f = resolveMediaFile(ctx, refOrName);
            return (f != null && f.isFile()) ? f.length() : 0L;
        }
    }

    private static String validateImageBytes(byte[] bytes, String expectedMime) {
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
        if (opts.outWidth < 1 || opts.outHeight < 1
            || (long) opts.outWidth * opts.outHeight > MAX_MEDIA_PIXELS
            || opts.outMimeType == null
            || !expectedMime.equals(opts.outMimeType)) {
            throw new IllegalArgumentException("Invalid image dimensions or type");
        }
        return opts.outMimeType.substring(6).replace("jpeg", "jpg");
    }

    private static String sha256Hex(byte[] bytes) throws Exception {
        StringBuilder hex = new StringBuilder(64);
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
        for (byte b : digest) {
            hex.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        }
        return hex.toString();
    }

    private static byte[] readAllBytesBounded(File file, long maxBytes) throws IOException {
        long initLen = Math.min(file.length(), maxBytes);
        ByteArrayOutputStream bos = new ByteArrayOutputStream(initLen > 0 && initLen <= Integer.MAX_VALUE ? (int) initLen : 8192);
        byte[] buf = new byte[8192];
        long total = 0;
        try (BufferedInputStream bis = new BufferedInputStream(new FileInputStream(file))) {
            int n;
            while ((n = bis.read(buf)) > 0) {
                total += n;
                if (total > maxBytes) {
                    throw new IllegalArgumentException("Media file exceeds export limits");
                }
                bos.write(buf, 0, n);
            }
        }
        return bos.toByteArray();
    }

    private static String addImage(Context ctx, String imgRef, File workDir, JSONObject mediaMap, List<File> mediaFiles) throws Exception {
        if (imgRef == null || imgRef.isEmpty()) return "";
        byte[] bytes;
        String expectedMime;
        if (imgRef.startsWith("media:")) {
            synchronized (MEDIA_LOCK) {
                File f = resolveMediaFile(ctx, imgRef);
                if (f == null || !f.isFile()) {
                    throw new IllegalArgumentException("Referenced media file not found");
                }
                long len = f.length();
                if (len <= 0 || len > MAX_MEDIA_BYTES) {
                    throw new IllegalArgumentException("Media file exceeds export limits or is empty");
                }
                expectedMime = mimeForMediaExt(f.getName());
                if (expectedMime == null) {
                    throw new IllegalArgumentException("Unsupported image format");
                }
                bytes = readAllBytesBounded(f, MAX_MEDIA_BYTES);
            }
            if (bytes.length == 0) {
                throw new IllegalArgumentException("Media file is empty");
            }
        } else {
            int comma = imgRef.indexOf(',');
            if (comma < 0 || comma > 40 || imgRef.length() > MAX_MEDIA_DATA_URL_LEN) {
                throw new IllegalArgumentException("Image exceeds export limits or has an invalid header");
            }
            String header = imgRef.substring(0, comma).replace("image/jpg;", "image/jpeg;");
            if (!header.matches("data:image/(jpeg|png|webp|gif);base64")) {
                throw new IllegalArgumentException("Unsupported image format");
            }
            expectedMime = header.substring(5, header.length() - 7);
            bytes = Base64.decode(imgRef.substring(comma + 1), Base64.DEFAULT);
            if (bytes.length == 0 || bytes.length > MAX_MEDIA_BYTES) {
                throw new IllegalArgumentException("Invalid image size");
            }
        }
        String ext = validateImageBytes(bytes, expectedMime);
        String fname = "dm_" + sha256Hex(bytes) + "." + ext;
        int count = mediaFiles.size();
        for (int i = 0; i < count; i++) {
            if (fname.equals(mediaMap.optString(String.valueOf(i)))) {
                return "<img src=\"" + fname + "\">";
            }
        }
        File mf = new File(workDir, String.valueOf(count));
        try (FileOutputStream fos = new FileOutputStream(mf)) {
            fos.write(bytes);
        }
        mediaMap.put(String.valueOf(count), fname);
        mediaFiles.add(mf);
        return "<img src=\"" + fname + "\">";
    }

    static TreeSet<Integer> clozeOrdinals(String text) {
        TreeSet<Integer> ords = new TreeSet<>();
        if (text == null || text.isEmpty()) return ords;
        Matcher m = CLOZE_PATTERN.matcher(text);
        while (m.find()) {
            String body = m.group(2);
            int sep = body.indexOf("::");
            String ans = stripUnicodeWs(sep >= 0 ? body.substring(0, sep) : body);
            if (ans.isEmpty()) continue;
            ords.add(Integer.parseInt(m.group(1)) - 1);
        }
        return ords;
    }

    static List<String> buildMaskTokens(String targetWord, String ankiCloze) {
        LinkedHashSet<String> seenLower = new LinkedHashSet<>();
        List<String> tokens = new ArrayList<>();
        if (targetWord != null && !targetWord.trim().isEmpty()) {
            for (String raw : targetWord.trim().split("\\s+")) {
                addCleanMaskToken(raw, seenLower, tokens);
            }
        }
        if (tokens.isEmpty() && ankiCloze != null && !ankiCloze.isEmpty()) {
            Matcher m = CLOZE_PATTERN.matcher(ankiCloze);
            while (m.find()) {
                String body = m.group(2);
                int sep = body.indexOf("::");
                String ans = sep >= 0 ? body.substring(0, sep) : body;
                addCleanMaskToken(ans, seenLower, tokens);
            }
        }
        Collections.sort(tokens, new Comparator<String>() {
            @Override
            public int compare(String a, String b) {
                return Integer.compare(b.length(), a.length());
            }
        });
        return tokens;
    }

    private static void addCleanMaskToken(String raw, LinkedHashSet<String> seenLower, List<String> tokens) {
        if (raw == null) return;
        String cleaned = EDGE_PUNCT_PATTERN.matcher(raw).replaceAll("");
        if (cleaned.isEmpty()) return;
        String key = cleaned.toLowerCase(Locale.ROOT);
        if (seenLower.add(key)) {
            tokens.add(cleaned);
        }
    }

    private static Pattern buildMaskPattern(String targetWord, String ankiCloze) {
        List<String> tokens = buildMaskTokens(targetWord, ankiCloze);
        if (tokens.isEmpty()) return null;
        StringBuilder rx = new StringBuilder("(?:");
        for (int i = 0; i < tokens.size(); i++) {
            if (i > 0) rx.append('|');
            rx.append(Pattern.quote(tokens.get(i)));
        }
        rx.append(')');
        return Pattern.compile(rx.toString(), Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    }

    static String maskContextLine(String line, String targetWord, String ankiCloze) {
        if (line == null || line.isEmpty()) return "";
        Pattern p = buildMaskPattern(targetWord, ankiCloze);
        if (p == null) return line;
        return p.matcher(line).replaceAll(Matcher.quoteReplacement("[...]"));
    }

    static String guid(String mode, String cardId, String sentId) {
        if (!cardId.matches("[A-Za-z0-9_-]{1,100}") || !sentId.matches("[A-Za-z0-9_-]{0,100}")) {
            throw new IllegalArgumentException("Invalid scene or sentence ID");
        }
        return UUID.nameUUIDFromBytes(("com.nara.dragonmine/" + mode + "/" + cardId + "/" + sentId).getBytes(StandardCharsets.UTF_8)).toString();
    }

    static void pruneExports(File exportsDir) {
        File[] files = exportsDir.listFiles();
        if (files == null) return;
        long cutoff = System.currentTimeMillis() - 1209600000L;
        for (File f : files) {
            if (f.isFile() && f.lastModified() < cutoff && f.getName().matches("(?:DragonMine_[A-Za-z0-9_-]+\\.apkg|DragonMine_backup_[A-Za-z0-9_-]+\\.json|dm_[0-9A-Za-z_-]+\\.partial|dm_bak_[0-9A-Za-z_-]+\\.tmp)")) {
                f.delete();
            }
        }
    }

    private static String normalizeMarkupTag(String tok) {
        if ("<span class=\"cloze-mark\">".equals(tok)
                || "<span class=\"cloze-reveal\">".equals(tok)
                || "<span class=\"target-ul\">".equals(tok)) {
            return "<span style=\"color:#e2c685;text-decoration:underline\">";
        }
        if ("<span class=\"t5\">".equals(tok)) {
            return "<span class=\"t0\">";
        }
        if ("<span class=\"t5 py-cloze\">".equals(tok)) {
            return "<span class=\"t0 py-cloze\">";
        }
        if ("<span class=\"py-cloze t5\">".equals(tok)) {
            return "<span class=\"py-cloze t0\">";
        }
        return tok;
    }

    static String safeMarkup(String s) {
        if (s == null) return "";
        Pattern p = Pattern.compile("<[^>]*>|<");
        Matcher m = p.matcher(s.replace(SEP, " "));
        StringBuffer sb = new StringBuffer();
        int openSpans = 0;
        while (m.find()) {
            String tok = m.group();
            String norm = normalizeMarkupTag(tok);
            String rep;
            if (SAFE_TAG.matcher(norm).matches()) {
                if ("</span>".equals(norm)) {
                    if (openSpans > 0) {
                        openSpans--;
                        rep = norm;
                    } else {
                        rep = escHtml(tok);
                    }
                } else if (norm.startsWith("<span")) {
                    openSpans++;
                    rep = norm;
                } else {
                    rep = norm;
                }
            } else {
                rep = escHtml(tok);
            }
            m.appendReplacement(sb, Matcher.quoteReplacement(rep));
        }
        m.appendTail(sb);
        while (openSpans > 0) {
            sb.append("</span>");
            openSpans--;
        }
        return sb.toString();
    }

    private static JSONArray safeSentences(JSONArray arr) throws Exception {
        JSONArray out = new JSONArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject src = arr.getJSONObject(i);
            JSONObject dst = new JSONObject();
            for (String k : new String[]{"maskedHtml", "revealHtml", "pinyinHtml"}) {
                dst.put(k, safeMarkup(optStr(src, k, "")));
            }
            for (String k : new String[]{"hint", "targetWord"}) {
                dst.put(k, optStr(src, k, ""));
            }
            out.put(dst);
        }
        return out;
    }

    private static void createSchema(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null)");
        db.execSQL("CREATE TABLE notes (id integer primary key, guid text not null unique, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null)");
        db.execSQL("CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null)");
        db.execSQL("CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null)");
        db.execSQL("CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null)");
        db.execSQL("CREATE INDEX ix_notes_usn ON notes (usn)");
        db.execSQL("CREATE INDEX ix_cards_usn ON cards (usn)");
        db.execSQL("CREATE INDEX ix_revlog_usn ON revlog (usn)");
        db.execSQL("CREATE INDEX ix_cards_nid ON cards (nid)");
        db.execSQL("CREATE INDEX ix_cards_sched ON cards (did, queue, due)");
        db.execSQL("CREATE INDEX ix_revlog_cid ON revlog (cid)");
        db.execSQL("CREATE INDEX ix_notes_csum ON notes (csum)");
    }

    private static JSONObject buildLegacyModels(long nowSec) throws Exception {
        String css = ".card { font-family: 'Noto Sans SC', sans-serif; font-size: 22px; text-align: center; color: #f7f2e7; background: #101713; padding: 16px; } " +
                     ".cloze { font-weight: bold; color: #e2c685; } " +
                     ".scene-img img { max-width: 100%; border-radius: 12px; margin: 12px auto; border: 1px solid #d4af6a; display: block; } " +
                     ".pinyin { font-size: 19px; margin: 8px 0; } " +
                     ".t1 { color: #f87171; } .t2 { color: #fbbf24; } .t3 { color: #34d399; } .t4 { color: #60a5fa; } .t0 { color: #cbd5e1; } .py-cloze { font-weight: 900; text-decoration: underline; background: rgba(212,175,106,0.22); border-radius: 4px; padding: 0 3px; } .spotlight { font-size: 20px; font-weight: 800; color: #e2c685; margin: 6px 0; } .pleco { font-size: 13px; color: #8fb89a; text-decoration: none; border: 1px solid rgba(143,184,154,0.4); border-radius: 999px; padding: 2px 8px; margin-left: 6px; } .tts-word { font-size: 13px; color: #a8b5ac; margin-top: 4px; } " +
                     ".meaning { font-size: 18px; color: #d6ded8; margin: 6px 0; } " +
                     ".hmm { font-size: 14px; color: #a8b5ac; font-style: italic; margin-top: 6px; }";

        JSONObject clozeModel = new JSONObject();
        clozeModel.put("id", MODEL_CLOZE_ID);
        clozeModel.put("name", "DragonMine Cloze");
        clozeModel.put("type", 1);
        clozeModel.put("mod", nowSec);
        clozeModel.put("usn", -1);
        clozeModel.put("sortf", 0);
        clozeModel.put("did", DECK_ID);
        clozeModel.put("css", css);
        clozeModel.put("latexPre", "");
        clozeModel.put("latexPost", "");
        clozeModel.put("req", new JSONArray("[[0,\"any\",[0]]]"));
        clozeModel.put("tags", new JSONArray());
        clozeModel.put("vers", new JSONArray());
        clozeModel.put("flds", makeFields(new String[]{"Text", "Image", "Pinyin", "Meaning", "HMM", "TTS", "BackImage", "TargetWord", "WordTTS", "BackContext"}));
        JSONObject cTmpl = new JSONObject();
        cTmpl.put("name", "Cloze");
        cTmpl.put("ord", 0);
        cTmpl.put("qfmt", "<div class='sentence'>{{cloze:Text}}</div><div class='scene-img'>{{Image}}</div>");
        cTmpl.put("afmt", "<div class='sentence'>{{cloze:Text}}</div><hr id='answer'>{{#TargetWord}}<div class='spotlight'><span id='dm-tw'>{{TargetWord}}</span> <a id='dm-pleco' class='pleco' href='#'>&#x1F50D; Pleco</a></div><script>(function(){try{var el=document.getElementById('dm-tw');var tw=(el&&el.textContent?el.textContent:'').trim();var a=document.getElementById('dm-pleco');if(a&&tw){a.href='plecoapi://x-callback-url/s?q='+encodeURIComponent(tw.split(/\\s+/)[0]);}}catch(e){}})();</script>{{/TargetWord}}<div class='pinyin'>{{Pinyin}}</div><div id='dm-mean' class='meaning'>{{Meaning}}</div>{{#HMM}}<div class='hmm'>&#x1F3AC; {{HMM}}</div>{{/HMM}}<div class='scene-img'>{{BackImage}}</div>{{#BackContext}}{{BackContext}}{{/BackContext}}{{#WordTTS}}<div class='tts-word'>Word: {{tts zh_CN:WordTTS}}</div>{{/WordTTS}}{{#TTS}}<div class='tts'>Line: {{tts zh_CN:TTS}}</div>{{/TTS}}");
        cTmpl.put("bqfmt", "");
        cTmpl.put("bafmt", "");
        cTmpl.put("did", JSONObject.NULL);
        clozeModel.put("tmpls", new JSONArray().put(cTmpl));

        JSONObject dynModel = new JSONObject();
        dynModel.put("id", MODEL_DYN_ID);
        dynModel.put("name", "DragonMine Dynamic");
        dynModel.put("type", 0);
        dynModel.put("mod", nowSec);
        dynModel.put("usn", -1);
        dynModel.put("sortf", 0);
        dynModel.put("did", DECK_ID);
        dynModel.put("css", css);
        dynModel.put("latexPre", "");
        dynModel.put("latexPost", "");
        dynModel.put("req", new JSONArray("[[0,\"any\",[0]]]"));
        dynModel.put("tags", new JSONArray());
        dynModel.put("vers", new JSONArray());
        dynModel.put("flds", makeFields(new String[]{"SentencesJson", "Image", "Meaning", "HMM", "TTS", "BackImage", "TargetWord"}));
        JSONObject dTmpl = new JSONObject();
        dTmpl.put("name", "Rotating Recall");
        dTmpl.put("ord", 0);
        dTmpl.put("qfmt", "<div id='dm-raw' style='display:none'>{{SentencesJson}}</div><div id='dm-q' class='sentence'></div><div class='scene-img'>{{Image}}</div><script>(function(){try{var arr=JSON.parse(document.getElementById('dm-raw').textContent);var idx=Math.floor(Math.random()*arr.length);sessionStorage.setItem('dm_idx',idx);document.getElementById('dm-q').innerHTML=arr[idx].maskedHtml;}catch(e){}})();</script>");
        dTmpl.put("afmt", "<div id='dm-raw' style='display:none'>{{SentencesJson}}</div><div id='dm-a' class='sentence'></div><div id='dm-spot' class='spotlight'></div><div id='dm-py' class='pinyin'></div><hr id='answer'><div id='dm-mean' class='meaning'>{{Meaning}}</div>{{#HMM}}<div class='hmm'>&#x1F3AC; {{HMM}}</div>{{/HMM}}<div class='scene-img'>{{BackImage}}</div>{{#TargetWord}}<div class='tts-word'>Word: {{tts zh_CN:TargetWord}}</div>{{/TargetWord}}{{#TTS}}<div class='tts'>Line: {{tts zh_CN:TTS}}</div>{{/TTS}}<script>(function(){try{var arr=JSON.parse(document.getElementById('dm-raw').textContent);var idx=parseInt(sessionStorage.getItem('dm_idx')||'0',10)%arr.length;document.getElementById('dm-a').innerHTML=arr[idx].revealHtml;document.getElementById('dm-py').innerHTML=arr[idx].pinyinHtml||'';if(arr[idx].hint){document.getElementById('dm-mean').textContent=arr[idx].hint;}var tw=arr[idx].targetWord||'';if(tw){var el=document.getElementById('dm-spot'),a=document.createElement('a');el.textContent=tw+' ';a.className='pleco';a.href='plecoapi://x-callback-url/s?q='+encodeURIComponent(tw.split(' ')[0]);a.textContent='🔍 Pleco';el.appendChild(a);}}catch(e){}})();</script>");
        dTmpl.put("bqfmt", "");
        dTmpl.put("bafmt", "");
        dTmpl.put("did", JSONObject.NULL);
        dynModel.put("tmpls", new JSONArray().put(dTmpl));

        JSONObject models = new JSONObject();
        models.put(String.valueOf(MODEL_CLOZE_ID), clozeModel);
        models.put(String.valueOf(MODEL_DYN_ID), dynModel);
        return models;
    }

    private static JSONObject makeBaseModel(long id, String name, int type, long deckId, String css, long nowSec, String[] fieldNames, String tmplName, String qfmt, String afmt) throws Exception {
        JSONObject model = new JSONObject();
        model.put("id", id);
        model.put("name", name);
        model.put("type", type);
        model.put("mod", nowSec);
        model.put("usn", -1);
        model.put("sortf", 0);
        model.put("did", deckId);
        model.put("css", css);
        model.put("latexPre", "");
        model.put("latexPost", "");
        model.put("req", new JSONArray("[[0,\"any\",[0]]]"));
        model.put("tags", new JSONArray());
        model.put("vers", new JSONArray());
        model.put("flds", makeFields(fieldNames));
        JSONObject tmpl = new JSONObject();
        tmpl.put("name", tmplName);
        tmpl.put("ord", 0);
        tmpl.put("qfmt", qfmt);
        tmpl.put("afmt", afmt);
        tmpl.put("bqfmt", "");
        tmpl.put("bafmt", "");
        tmpl.put("did", JSONObject.NULL);
        model.put("tmpls", new JSONArray().put(tmpl));
        return model;
    }

    private static JSONObject makeDeck(long id, String name, String desc, long confId, long nowSec) throws Exception {
        JSONObject deck = new JSONObject();
        deck.put("id", id);
        deck.put("name", name);
        deck.put("mod", nowSec);
        deck.put("usn", -1);
        deck.put("lrnToday", new JSONArray("[0,0]"));
        deck.put("revToday", new JSONArray("[0,0]"));
        deck.put("newToday", new JSONArray("[0,0]"));
        deck.put("timeToday", new JSONArray("[0,0]"));
        deck.put("collapsed", false);
        deck.put("browserCollapsed", false);
        deck.put("desc", desc);
        deck.put("dyn", 0);
        deck.put("conf", confId);
        deck.put("extendNew", 10);
        deck.put("extendRev", 50);
        return deck;
    }

    private static JSONObject makeDeckConfig(long id, String name, long nowSec, int newPerDay, boolean autoplay, boolean replayq) throws Exception {
        JSONObject cfg = new JSONObject();
        cfg.put("id", id);
        cfg.put("name", name);
        cfg.put("mod", nowSec);
        cfg.put("usn", -1);
        cfg.put("maxTaken", 60);
        cfg.put("autoplay", autoplay);
        cfg.put("timer", 0);
        cfg.put("replayq", replayq);
        JSONObject newCfg = new JSONObject();
        newCfg.put("bury", true);
        newCfg.put("delays", new JSONArray("[1,10]"));
        newCfg.put("initialFactor", 2500);
        newCfg.put("ints", new JSONArray("[1,4,7]"));
        newCfg.put("order", 1);
        newCfg.put("perDay", newPerDay);
        cfg.put("new", newCfg);
        JSONObject revCfg = new JSONObject();
        revCfg.put("bury", true);
        revCfg.put("ease4", 1.3);
        revCfg.put("fuzz", 0.05);
        revCfg.put("ivlFct", 1);
        revCfg.put("maxIvl", 36500);
        revCfg.put("minSpace", 1);
        revCfg.put("perDay", 200);
        cfg.put("rev", revCfg);
        JSONObject lapseCfg = new JSONObject();
        lapseCfg.put("delays", new JSONArray("[10]"));
        lapseCfg.put("leechAction", 0);
        lapseCfg.put("leechFails", 8);
        lapseCfg.put("minInt", 1);
        lapseCfg.put("mult", 0);
        cfg.put("lapse", lapseCfg);
        return cfg;
    }

    private static void insertCol(SQLiteDatabase db, String deckName, long nowSec, long nowMs, int nextPos) throws Exception {
        JSONObject models = buildLegacyModels(nowSec);
        JSONObject deck = makeDeck(DECK_ID, deckName, "Mined with DragonMine", 1, nowSec);
        JSONObject decks = new JSONObject();
        decks.put(String.valueOf(DECK_ID), deck);
        decks.put("1", makeDeck(1, "Default", "", 1, nowSec));

        String conf = "{\"nextPos\":" + nextPos + ",\"estTimes\":true,\"activeDecks\":[" + DECK_ID + "],\"sortType\":\"noteFld\",\"timeLim\":0,\"sortBackwards\":false,\"addToCur\":true,\"curDeck\":" + DECK_ID + ",\"newBury\":true,\"newSpread\":0,\"dueCounts\":true,\"curModel\":" + MODEL_CLOZE_ID + ",\"collapseTime\":1200}";

        db.execSQL("INSERT INTO col VALUES (1,?,?,?,?,0,0,0,?,?,?,?,'{}')", new Object[]{
            nowSec, nowMs, nowMs, 11, conf, models.toString(), decks.toString(), DEFAULT_DCONF_JSON
        });
    }

    private static void insertMultiDeckCol(SQLiteDatabase db, String deckName, String mode, long nowSec, long nowMs, ExportState state) throws Exception {
        JSONObject models = new JSONObject();
        JSONObject decks = new JSONObject();
        decks.put("1", makeDeck(1, "Default", "", 1, nowSec));
        JSONObject dconf = new JSONObject(DEFAULT_DCONF_JSON);
        JSONArray activeDecks = new JSONArray();
        long firstDeckId = 0L;
        long firstModelId = 0L;

        if (state.readingNotes > 0) {
            String readingCss = ".card { font-family: 'Noto Sans SC', sans-serif; font-size: 21px; color: #f7f2e7; background: #101713; padding: 18px; } " +
                                ".reading-front { text-align: left; line-height: 1.75; } " +
                                ".reading-back { font-size: 18px; color: #d6ded8; text-align: left; line-height: 1.55; margin-top: 10px; }";
            models.put(String.valueOf(MODEL_READING_ID), makeBaseModel(
                MODEL_READING_ID,
                DECK_READING_NAME,
                0,
                DECK_READING_ID,
                readingCss,
                nowSec,
                new String[]{"Sentences", "Meaning"},
                "Reading",
                "<div class='reading-front'>{{Sentences}}</div>",
                "<div class='reading-front'>{{Sentences}}</div><hr id='answer'><div class='reading-back'>{{Meaning}}</div>"
            ));
            decks.put(String.valueOf(DECK_READING_ID), makeDeck(DECK_READING_ID, DECK_READING_NAME, "DragonMine Reading Pack", DCONF_READING_ID, nowSec));
            dconf.put(String.valueOf(DCONF_READING_ID), makeDeckConfig(DCONF_READING_ID, DECK_READING_NAME, nowSec, 12, false, false));
            activeDecks.put(DECK_READING_ID);
            if (firstDeckId == 0L) {
                firstDeckId = DECK_READING_ID;
                firstModelId = MODEL_READING_ID;
            }
        }

        if (state.listeningNotes > 0) {
            String listeningCss = ".card { font-family: 'Noto Sans SC', sans-serif; font-size: 24px; text-align: center; color: #f7f2e7; background: #101713; padding: 20px; } " +
                                  ".listen-front { margin: 24px 0; } " +
                                  ".listen-back { line-height: 1.6; }";
            models.put(String.valueOf(MODEL_LISTENING_ID), makeBaseModel(
                MODEL_LISTENING_ID,
                DECK_LISTENING_NAME,
                0,
                DECK_LISTENING_ID,
                listeningCss,
                nowSec,
                new String[]{"Sentence"},
                "Listening",
                "<div class='listen-front'>{{tts zh_CN:Sentence}}</div>",
                "<div class='listen-back'>{{Sentence}}</div>"
            ));
            decks.put(String.valueOf(DECK_LISTENING_ID), makeDeck(DECK_LISTENING_ID, DECK_LISTENING_NAME, "DragonMine Listening", DCONF_LISTENING_ID, nowSec));
            dconf.put(String.valueOf(DCONF_LISTENING_ID), makeDeckConfig(DCONF_LISTENING_ID, DECK_LISTENING_NAME, nowSec, 20, true, false));
            activeDecks.put(DECK_LISTENING_ID);
            if (firstDeckId == 0L) {
                firstDeckId = DECK_LISTENING_ID;
                firstModelId = MODEL_LISTENING_ID;
            }
        }

        if (state.speakingNotes > 0) {
            String speakingCss = ".card { font-family: 'Noto Sans SC', sans-serif; font-size: 22px; text-align: center; color: #f7f2e7; background: #101713; padding: 16px; } " +
                                 ".cloze { font-weight: bold; color: #e2c685; } " +
                                 ".scene-img img { max-width: 100%; border-radius: 12px; margin: 12px auto; border: 1px solid #d4af6a; display: block; } " +
                                 ".tts { margin-top: 10px; }";
            models.put(String.valueOf(MODEL_SPEAKING_ID), makeBaseModel(
                MODEL_SPEAKING_ID,
                DECK_SPEAKING_NAME,
                1,
                DECK_SPEAKING_ID,
                speakingCss,
                nowSec,
                new String[]{"Text", "TTS", "Image", "BackImage"},
                "Speaking Cloze",
                "<div class='speak-front'>{{cloze:Text}}</div>{{#Image}}<div class='scene-img'>{{Image}}</div>{{/Image}}",
                "<div class='speak-back'>{{cloze:Text}}</div><hr id='answer'>{{#BackImage}}<div class='scene-img'>{{BackImage}}</div>{{/BackImage}}{{#TTS}}<div class='tts'>{{tts zh_CN:TTS}}</div>{{/TTS}}"
            ));
            decks.put(String.valueOf(DECK_SPEAKING_ID), makeDeck(DECK_SPEAKING_ID, DECK_SPEAKING_NAME, "DragonMine Speaking (Native Only)", DCONF_SPEAKING_ID, nowSec));
            dconf.put(String.valueOf(DCONF_SPEAKING_ID), makeDeckConfig(DCONF_SPEAKING_ID, DECK_SPEAKING_NAME, nowSec, 20, true, true));
            activeDecks.put(DECK_SPEAKING_ID);
            if (firstDeckId == 0L) {
                firstDeckId = DECK_SPEAKING_ID;
                firstModelId = MODEL_SPEAKING_ID;
            }
        }

        if (state.legacyNotes > 0) {
            JSONObject legacyModels = buildLegacyModels(nowSec);
            models.put(String.valueOf(MODEL_CLOZE_ID), legacyModels.getJSONObject(String.valueOf(MODEL_CLOZE_ID)));
            models.put(String.valueOf(MODEL_DYN_ID), legacyModels.getJSONObject(String.valueOf(MODEL_DYN_ID)));
            decks.put(String.valueOf(DECK_ID), makeDeck(DECK_ID, deckName, "Mined with DragonMine", 1, nowSec));
            activeDecks.put(DECK_ID);
            if (firstDeckId == 0L) {
                firstDeckId = DECK_ID;
                firstModelId = "dynamic".equals(mode) ? MODEL_DYN_ID : MODEL_CLOZE_ID;
            }
        }

        JSONObject confObj = new JSONObject();
        confObj.put("nextPos", state.dueCounter);
        confObj.put("estTimes", true);
        confObj.put("activeDecks", activeDecks);
        confObj.put("sortType", "noteFld");
        confObj.put("timeLim", 0);
        confObj.put("sortBackwards", false);
        confObj.put("addToCur", true);
        confObj.put("curDeck", firstDeckId);
        confObj.put("newBury", true);
        confObj.put("newSpread", 0);
        confObj.put("dueCounts", true);
        confObj.put("curModel", firstModelId);
        confObj.put("collapseTime", 1200);

        db.execSQL("INSERT INTO col VALUES (1,?,?,?,?,0,0,0,?,?,?,?,'{}')", new Object[]{
            nowSec, nowMs, nowMs, 11, confObj.toString(), models.toString(), decks.toString(), dconf.toString()
        });
    }

    private static JSONArray makeFields(String[] names) throws Exception {
        JSONArray arr = new JSONArray();
        for (int i = 0; i < names.length; i++) {
            JSONObject f = new JSONObject();
            f.put("name", names[i]);
            f.put("ord", i);
            f.put("sticky", false);
            f.put("rtl", false);
            f.put("font", "Arial");
            f.put("size", 20);
            f.put("media", new JSONArray());
            arr.put(f);
        }
        return arr;
    }

    private static void insertNote(SQLiteDatabase db, long id, String guid, long mid, long mod, String flds, String sfld) throws Exception {
        insertNote(db, id, guid, mid, mod, " dragonmine ", flds, sfld);
    }

    private static void insertNote(SQLiteDatabase db, long id, String guid, long mid, long mod, String tags, String flds, String sfld) throws Exception {
        long csum = fieldChecksum(sfld);
        db.execSQL("INSERT INTO notes VALUES (?,?,?,?,?,?,?,?,?,0,'')", new Object[]{
            id, guid, mid, mod, -1, tags, flds, sfld, csum
        });
    }

    private static void insertCard(SQLiteDatabase db, long id, long nid, long did, int ord, long mod, int due) {
        db.execSQL("INSERT INTO cards VALUES (?,?,?,?,?,?,0,0,?,0,0,0,0,0,0,0,0,'')", new Object[]{
            id, nid, did, ord, mod, -1, due
        });
    }

    private static long fieldChecksum(String data) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-1");
        byte[] digest = md.digest(data.getBytes(StandardCharsets.UTF_8));
        long val = 0;
        for (int i = 0; i < 4; i++) {
            val = (val << 8) | (digest[i] & 0xFFL);
        }
        return val;
    }

    private static String escHtml(String s) {
        if (s == null) return "";
        return s.replace("\r\n", "\n")
            .replace("\r", "\n")
            .replace(SEP, " ")
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
            .replace("'", "&#39;")
            .replace("\n", "<br>");
    }

    private static void addToZip(ZipOutputStream zos, File file, String entryName) throws Exception {
        zos.putNextEntry(new ZipEntry(entryName));
        byte[] buf = new byte[8192];
        try (BufferedInputStream bis = new BufferedInputStream(new FileInputStream(file))) {
            int len;
            while ((len = bis.read(buf)) > 0) {
                zos.write(buf, 0, len);
            }
        }
        zos.closeEntry();
    }

    private static void deleteRecursive(File f) {
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        f.delete();
    }
}
