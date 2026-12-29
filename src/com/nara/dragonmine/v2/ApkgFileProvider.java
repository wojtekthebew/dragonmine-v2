package com.nara.dragonmine.v2;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

public class ApkgFileProvider extends ContentProvider {
    public static final String AUTHORITY = "com.nara.dragonmine.v2.files";

    @Override
    public boolean onCreate() {
        return true;
    }

    private File exportFile(Uri uri) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if (uri.getPathSegments().size() != 1 || name == null || !name.matches("DragonMine_[A-Za-z0-9_-]+\\.(?:apkg|json)")) {
            throw new FileNotFoundException("Invalid export name");
        }
        File exportsDir = new File(getContext().getFilesDir(), "exports");
        File file = new File(exportsDir, name);
        try {
            String dirCanon = exportsDir.getCanonicalPath();
            String fileCanon = file.getCanonicalPath();
            if (!fileCanon.startsWith(dirCanon + File.separator)) {
                throw new FileNotFoundException("Invalid export path");
            }
        } catch (IOException e) {
            throw new FileNotFoundException("Invalid export path");
        }
        if (!file.isFile()) {
            throw new FileNotFoundException("Export not found");
        }
        return file;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) {
            throw new FileNotFoundException("Read only");
        }
        return ParcelFileDescriptor.open(exportFile(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        String name = uri.getLastPathSegment();
        if (name != null && name.endsWith(".json")) {
            return "application/json";
        }
        return "application/octet-stream";
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        String[] cols = (projection != null && projection.length > 0)
            ? projection
            : new String[]{"_display_name", "_size"};
        MatrixCursor cursor = new MatrixCursor(cols);
        try {
            File file = exportFile(uri);
            Object[] row = new Object[cols.length];
            for (int i = 0; i < cols.length; i++) {
                if ("_display_name".equals(cols[i])) {
                    row[i] = file.getName();
                } else if ("_size".equals(cols[i])) {
                    row[i] = file.length();
                } else {
                    row[i] = null;
                }
            }
            cursor.addRow(row);
        } catch (FileNotFoundException ignored) {
        }
        return cursor;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
