ALTER TABLE library.completed_uploads ADD COLUMN duplicate boolean NOT NULL DEFAULT false;

CREATE FUNCTION library.guard_file_sharing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('library-sharing:' || NEW.user_id, 0));
  IF EXISTS (
    SELECT 1 FROM library.fitness_media
    WHERE user_id = NEW.user_id AND file_id = NEW.id
      AND (NEW.expires_at IS NOT NULL OR (NEW.visibility <> 'private' AND NOT allow_sharing))
  ) THEN
    RAISE EXCEPTION 'Fitness media files must stay permanent. Only progress photos with sharing enabled can be shared.'
      USING ERRCODE = '23514', CONSTRAINT = 'fitness_media_guard_file';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION library.guard_collection_sharing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('library-sharing:' || NEW.user_id, 0));
  IF NEW.visibility <> 'private' AND EXISTS (
    SELECT 1 FROM library.collection_files cf JOIN library.fitness_media fm USING (user_id, file_id)
    WHERE cf.user_id = NEW.user_id AND cf.collection_id = NEW.id AND NOT fm.allow_sharing
  ) THEN
    RAISE EXCEPTION 'A collection with fitness media must stay private.'
      USING ERRCODE = '23514', CONSTRAINT = 'fitness_media_guard_collection';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION library.guard_collection_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('library-sharing:' || NEW.user_id, 0));
  IF EXISTS (
    SELECT 1 FROM library.fitness_media
    WHERE user_id = NEW.user_id AND file_id = NEW.file_id AND NOT allow_sharing
  ) AND EXISTS (
    SELECT 1 FROM library.collections
    WHERE user_id = NEW.user_id AND id = NEW.collection_id AND visibility <> 'private'
  ) THEN
    RAISE EXCEPTION 'Fitness media can only be added to private collections.'
      USING ERRCODE = '23514', CONSTRAINT = 'fitness_media_guard_membership';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER fitness_media_guard_file BEFORE UPDATE OF visibility, expires_at ON library.files
  FOR EACH ROW EXECUTE FUNCTION library.guard_file_sharing();
CREATE TRIGGER fitness_media_guard_collection BEFORE UPDATE OF visibility ON library.collections
  FOR EACH ROW EXECUTE FUNCTION library.guard_collection_sharing();
CREATE TRIGGER fitness_media_guard_membership BEFORE INSERT OR UPDATE OF collection_id, file_id ON library.collection_files
  FOR EACH ROW EXECUTE FUNCTION library.guard_collection_membership();
