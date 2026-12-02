-- filesync.db as version 1 wrote it, frozen: a later version must open this and read these rows. Never edit it; a
-- version 2 gets its own fixture beside this one.
CREATE TABLE folder (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, token TEXT NOT NULL, volume TEXT);
CREATE TABLE file (folder INTEGER NOT NULL, rel TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, hash TEXT, other_volume INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (folder, rel));
CREATE TABLE gone (hash TEXT PRIMARY KEY, at INTEGER NOT NULL, name TEXT);
CREATE TABLE base (peer TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (peer, hash));
CREATE TABLE kept (peer TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (peer, hash));
CREATE TABLE readded (hash TEXT PRIMARY KEY);
CREATE TABLE part (hash TEXT NOT NULL, peer TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (hash, peer));
INSERT INTO folder VALUES (1, 'C:/Music', '00112233445566778899aabbccddeeff', NULL);
INSERT INTO file VALUES (1, 'Album/01 a.mp3', 3, 1700000000000000000, 's2:7692c3ad3540bb803c020b3aee66cd8887123234ea0c6e7143c0add73ff431ed', 0);
INSERT INTO file VALUES (1, 'cloud.mp3', 9, 1700000000000000001, NULL, 1);
INSERT INTO gone VALUES ('s2:aa', 1700000000, 'Old.mp3');
INSERT INTO base VALUES ('peer-1', 's2:7692c3ad3540bb803c020b3aee66cd8887123234ea0c6e7143c0add73ff431ed');
INSERT INTO kept VALUES ('peer-1', 's2:bb');
INSERT INTO readded VALUES ('s2:cc');
INSERT INTO part VALUES ('s2:dd', 'peer-1', '.dd.legato-part');
PRAGMA user_version = 1;
