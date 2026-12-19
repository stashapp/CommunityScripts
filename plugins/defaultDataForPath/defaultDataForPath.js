var PLUGIN_ID = "defaultDataForPath";
var jsonData = [];
var pluginSettings = {};
var taskLookupCache = null;

function loadJsonData() {
  var result = gql.Do("query { configuration { plugins } }", {});
  var plugins = result.configuration.plugins || {};
  var settings = plugins[PLUGIN_ID] || {};
  pluginSettings = settings;
  var raw = settings.jsonData;
  if (!raw) {
    log.Warn(
      "[DefaultDataForPath]: jsonData setting is empty, configure it in Settings > Plugins"
    );
    return null;
  }
  try {
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (e) {
    log.Error("[DefaultDataForPath]: invalid JSON in jsonData setting: " + e);
    return null;
  }
}

function ok() {
  return {
    output: "ok",
  };
}

function main() {
  var args = input.Args || {};
  var hookContext = args.hookContext || {};
  var type = hookContext.type;
  var ID = hookContext.id;

  if ((!type || !ID) && args.mode !== "unorganized") {
    // just return
    return ok();
  }

  var loaded = loadJsonData();
  if (!loaded) {
    return ok();
  }
  jsonData = loaded;

  if (args.mode === "unorganized") {
    runOnUnorganized();
    return ok();
  }

  applyDefaults(type, ID);
  return ok();
}

function runOnUnorganized() {
  taskLookupCache = Object.create(null);
  var counts = gql.Do("query unorganizedCounts { " +
    "findScenes(scene_filter: { organized: false }, filter: { per_page: 1 }) { count } " +
    "findImages(image_filter: { organized: false }, filter: { per_page: 1 }) { count } " +
    "findGalleries(gallery_filter: { organized: false }, filter: { per_page: 1 }) { count } }", {});
  var total = counts.findScenes.count + counts.findImages.count + counts.findGalleries.count;
  var types = [
    { type: "Scene.Create.Post", field: "findScenes", items: "scenes", filter: "scene_filter", paths: "files { path }" },
    { type: "Image.Create.Post", field: "findImages", items: "images", filter: "image_filter", paths: "visual_files { ... on ImageFile { path } ... on VideoFile { path } }" },
    { type: "Gallery.Create.Post", field: "findGalleries", items: "galleries", filter: "gallery_filter", paths: "folder { path } files { path }" },
  ];
  var processed = 0;
  var failed = 0;
  var skipped = 0;
  var examined = 0;
  log.Progress(0);
  log.Info("[DefaultDataForPath]: Starting task for " + total + " unorganized items.");
  for (var index = 0; index < types.length; index++) {
    var config = types[index];
    var page = 1;
    var items;
    do {
      var query = "query unorganizedItems($filter: FindFilterType!) { " + config.field +
        "(" + config.filter + ": { organized: false }, filter: $filter) { " + config.items +
        " { id organized " + config.paths + " studio { id } tags { id } performers { id } } } }";
      var result = gql.Do(query, { filter: { page: page, per_page: 100, sort: "id", direction: "ASC" } });
      items = result[config.field][config.items];
      for (var itemIndex = 0; itemIndex < items.length; itemIndex++) {
        var item = items[itemIndex];
        var files = item.files || item.visual_files || [];
        var itemPath = item.folder ? item.folder.path : (files[0] && files[0].path);
        if (!itemPath) {
          log.Warn("[DefaultDataForPath]: No path for " + config.type + " " + item.id);
          skipped++;
        } else {
          try {
            applyDefaults(config.type, item.id, itemPath, item);
            processed++;
          } catch (error) {
            failed++;
            log.Error("[DefaultDataForPath]: Failed to process " + config.type + " " + item.id + ": " + error);
          }
        }
        examined++;
        if (examined % 25 === 0) {
          log.Progress(total ? Math.min(examined / total, 0.99) : 0);
          log.Info("[DefaultDataForPath]: Examined " + examined + " of " + total +
            " unorganized items; " + skipped + " skipped, " + failed + " failed.");
        }
      }
      page++;
    } while (items.length === 100);
  }
  log.Progress(1);
  log.Info("[DefaultDataForPath]: Processed " + processed + " unorganized items; " + skipped + " skipped, " + failed + " failed.");
}

function applyDefaults(type, ID, itemPath, existing) {
  var name = "";
  if (type === "Scene.Create.Post") {
    if (!itemPath) itemPath = getScenePath(ID);
    name = "scene";
  } else if (type === "Gallery.Create.Post") {
    if (!itemPath) itemPath = getGalleryPath(ID);
    name = "gallery";
  } else if (type === "Image.Create.Post") {
    if (!itemPath) itemPath = getImagePath(ID);
    name = "image";
  }

  var defaultData = getDefaultData(itemPath, type);

  // create tags
  var defaultTags = [];
  for (var p = 0; p < defaultData.length; p++) {
    var tags = defaultData[p].tags;
    if (tags) {
      for (var t = 0; t < tags.length; t++) {
        var tag = tags[t];
        if (stringNotAlreadyPresent(tag, defaultTags)) defaultTags.push(tag);
      }
    }
  }

  // create studio
  var addStudio = false;
  var defaultStudioId = null;
  var defaultStudio;
  for (var p = 0; p < defaultData.length; p++) {
    var studio = defaultData[p].studio;
    if (studio && !(existing && existing.studio)) {
      var studioId = lookupId("studio", studio, getStudioId, existing);
      if (studioId) {
        defaultStudioId = studioId;
        addStudio = true;
        defaultStudio = studio;
      }
    }
  }

  var organize = false;
  for (var p = 0; p < defaultData.length; p++) {
    if (defaultData[p].organized === true) {
      organize = true;
      break;
    }
  }

  // create performers
  var defaultPerformers = [];
  for (var p = 0; p < defaultData.length; p++) {
    var performers = defaultData[p].performers;
    if (performers) {
      for (var t = 0; t < performers.length; t++) {
        var performer = performers[t];
        if (stringNotAlreadyPresent(performer, defaultPerformers))
          defaultPerformers.push(performer);
      }
    }
  }

  // convert tags to tagIds
  var addTags = false;
  var defaultTagIds = [];
  if (defaultTags) {
    for (var i = defaultTags.length - 1; i >= 0; i--) {
      var tagId = lookupId("tag", defaultTags[i], getTagId, existing);
      tagId ? defaultTagIds.push(tagId) : defaultTags.pop();
    }
    if (defaultTagIds && defaultTagIds.length != 0) {
      addTags = true;
    }
  }

  // convert performers to performerIds
  var addPerformers = false;
  var defaultPerformerIds = [];
  if (defaultPerformers) {
    for (var i = defaultPerformers.length - 1; i >= 0; i--) {
      var tagId = lookupId("performer", defaultPerformers[i], getPerformerId, existing);
      tagId ? defaultPerformerIds.push(tagId) : defaultPerformers.pop();
    }
    if (defaultPerformerIds && defaultPerformerIds.length != 0) {
      addPerformers = true;
    }
  }

  // Apply all and log
  var tags = addTags ? defaultTagIds : null;
  var studio = addStudio ? defaultStudioId : null;
  var performers = addPerformers ? defaultPerformerIds : null;

  if (existing) {
    var existingTags = existing.tags.map(function (tag) { return tag.id; });
    var existingPerformers = existing.performers.map(function (performer) { return performer.id; });
    var mergedTags = mergeIds(existingTags, tags);
    var mergedPerformers = mergeIds(existingPerformers, performers);
    if (mergedTags.length === existingTags.length && mergedPerformers.length === existingPerformers.length && !studio && !(organize && !existing.organized)) return;
    tags = mergedTags;
    performers = mergedPerformers;
    studio = existing.studio ? existing.studio.id : studio;
  }

  if (type === "Scene.Create.Post") {
    setSceneData(ID, tags, studio, performers, organize);
  } else if (type === "Gallery.Create.Post") {
    setGalleryData(ID, tags, studio, performers, organize);
  } else if (type === "Image.Create.Post") {
    setImageData(ID, tags, studio, performers, organize);
  }

  for (var o = 0; o < defaultTags.length; o++) {
    log.Info(
      "[DefaultDataForPath]: Added tag " +
        defaultTags[o] +
        " to " +
        name +
        " " +
        ID
    );
  }
  for (var o = 0; o < defaultPerformers.length; o++) {
    log.Info(
      "[DefaultDataForPath]: Added performer " +
        defaultPerformers[o] +
        " to " +
        name +
        " " +
        ID
    );
  }
  addStudio
    ? log.Info(
        "[DefaultDataForPath]: Added studio " +
          defaultStudio +
          " to " +
          name +
          " " +
          ID
      )
    : "";
  if (organize && !(existing && existing.organized)) {
    log.Info("[DefaultDataForPath]: Marked " + name + " " + ID + " organized");
  }
}

function mergeIds(existing, additions) {
  var result = existing.slice();
  for (var index = 0; additions && index < additions.length; index++) {
    if (result.indexOf(additions[index]) === -1) result.push(additions[index]);
  }
  return result;
}

function lookupId(type, name, lookup, existing) {
  if (!existing || !taskLookupCache) return lookup(name);
  var key = type + ":" + name;
  if (!(key in taskLookupCache)) taskLookupCache[key] = lookup(name);
  return taskLookupCache[key];
}

function getScenePath(ID) {
  var query =
    "\
query findScene($id: ID) {\
    findScene(id: $id) {\
        files {\
            path\
        }\
    }\
}";

  var variables = {
    id: ID,
  };

  var result = gql.Do(query, variables);
  var findScene = result.findScene;
  if (!findScene) {
    return null;
  }

  var path = findScene.files[0].path;
  return path;
}

function getImagePath(ID) {
  var query =
    "\
query findImage($id: ID) {\
    findImage(id: $id) {\
        visual_files {\
            ... on ImageFile {\
                path\
            }\
        }\
    }\
}";

  var variables = {
    id: ID,
  };

  var result = gql.Do(query, variables);
  var findImage = result.findImage;
  if (!findImage) {
    return null;
  }

  var path = findImage["visual_files"][0].path;
  return path;
}

function getGalleryPath(ID) {
  var query =
    "\
query findGallery($id: ID!) {\
    findGallery(id: $id) {\
        folder {\
            path\
        }\
    }\
}";

  var variables = {
    id: ID,
  };

  var result = gql.Do(query, variables);
  var findGallery = result.findGallery;
  if (!findGallery) {
    return null;
  }

  var path = findGallery.folder.path;
  return path;
}

function getTagId(tagName) {
  var query =
    "\
    query findTagId($filter: FindFilterType!, $entityFilter: TagFilterType) {\
      findTags(filter: $filter, tag_filter: $entityFilter) {\
            tags {\
                id\
              name\
            }\
        }\
    }";

  var variables = getLookupVariables(tagName, pluginSettings.createUnknownTags);

  var result = gql.Do(query, variables);
  var tagId = findExistingId(result.findTags.tags, tagName, pluginSettings.createUnknownTags);
  if (tagId) {
    return tagId;
  } else if (pluginSettings.createUnknownTags === true) {
    return createNamedEntity("tag", "TagCreateInput", tagName);
  } else {
    log.Error("TAG " + tagName + " DOES NOT EXIST IN STASH!");
    return null;
  }
}

function getPerformerId(performerName) {
  var query =
    "\
    query findPerformerId($filter: FindFilterType!, $entityFilter: PerformerFilterType) {\
      findPerformers(filter: $filter, performer_filter: $entityFilter) {\
            performers {\
                id\
              name\
            }\
        }\
    }";

  var variables = getLookupVariables(performerName, pluginSettings.createUnknownPerformers);

  var result = gql.Do(query, variables);
  var performerId = findExistingId(result.findPerformers.performers, performerName, pluginSettings.createUnknownPerformers);
  if (performerId) {
    return performerId;
  } else if (pluginSettings.createUnknownPerformers === true) {
    return createNamedEntity("performer", "PerformerCreateInput", performerName);
  } else {
    log.Error("PERFORMER " + performerName + " DOES NOT EXIST IN STASH!");
    return null;
  }
}

function getStudioId(studioName) {
  var query =
    "\
    query findStudioId($filter: FindFilterType!, $entityFilter: StudioFilterType) {\
      findStudios(filter: $filter, studio_filter: $entityFilter) {\
            studios {\
                id\
              name\
            }\
        }\
    }";

  var variables = getLookupVariables(studioName, pluginSettings.createUnknownStudios);

  var result = gql.Do(query, variables);
  var studioId = findExistingId(result.findStudios.studios, studioName, pluginSettings.createUnknownStudios);
  if (studioId) {
    return studioId;
  } else if (pluginSettings.createUnknownStudios === true) {
    return createNamedEntity("studio", "StudioCreateInput", studioName);
  } else {
    log.Error("STUDIO " + studioName + " DOES NOT EXIST IN STASH!");
    return null;
  }
}

function getLookupVariables(name, createUnknown) {
  if (createUnknown !== true) return { filter: { q: name } };
  var criterion = { value: name, modifier: "EQUALS" };
  return {
    filter: { per_page: -1 },
    entityFilter: { name: criterion, OR: { aliases: criterion } },
  };
}

function findExistingId(items, name, createUnknown) {
  if (createUnknown !== true) return items[0] ? items[0].id : null;
  var normalizedName = name.toLowerCase();
  for (var i = 0; i < items.length; i++) {
    if (items[i].name.toLowerCase() === normalizedName) return items[i].id;
  }
  return items[0] ? items[0].id : null;
}

function createNamedEntity(entity, inputType, name) {
  var operation = entity + "Create";
  var mutation = "mutation " + operation + "($input: " + inputType + "!) { " +
    operation + "(input: $input) { id } }";
  var result = gql.Do(mutation, { input: { name: name } });
  return result[operation] ? result[operation].id : null;
}

function stringNotAlreadyPresent(text, itemArray) {
  for (var i = 0; i < itemArray.length; i++) {
    if (itemArray[i] === text) {
      return false;
    }
  }
  return true;
}

function addAllData(
  obj,
  itemPath,
  directoryPath,
  defaultData,
  pTags,
  pPerformers,
  pStudio,
  pOrganized
) {
  if (obj) {
    if (obj.paths) {
      var paths = obj.paths;
      var captures = containsPath(paths, obj.matchDirectory ? directoryPath : itemPath);
      if (captures) {
        var matchedData = {
          studio: resolveCaptures(obj.studio, captures),
          organized: obj.organized === true || pOrganized === true,
          tags: obj.tags && obj.tags.map(function (tag) {
            return resolveCaptures(tag, captures);
          }),
          performers: obj.performers && obj.performers.map(function (performer) {
            return resolveCaptures(performer, captures);
          }),
        };
        // inject data from parent if avail
        if (pTags) {
          if (!matchedData.tags) {
            matchedData.tags = [];
          }
          matchedData.tags = matchedData.tags.concat(pTags);
        }
        if (pPerformers) {
          if (!matchedData.performers) {
            matchedData.performers = [];
          }
          matchedData.performers = matchedData.performers.concat(pPerformers);
        }
        if (pStudio) {
          matchedData.studio = pStudio;
        }
        defaultData.push(matchedData);
      }
    } else {
      // add defaults to children
      if (obj.tags) {
        if (!pTags) {
          pTags = obj.tags;
        } else {
          pTags = pTags.concat(obj.tags);
        }
      }
      if (obj.performers) {
        if (!pPerformers) {
          pPerformers = obj.performers;
        } else {
          pPerformers = pPerformers.concat(obj.performers);
        }
      }
      if (obj.studio) {
        pStudio = obj.studio;
      }
      if (obj.organized === true) {
        pOrganized = true;
      }
    }
    if (obj.children) {
      for (var o = 0; o < obj.children.length; o++) {
        defaultData = addAllData(
          obj.children[o],
          itemPath,
          directoryPath,
          defaultData,
          pTags,
          pPerformers,
          pStudio,
          pOrganized
        );
      }
    }
  }
  return defaultData;
}

function getDefaultData(itemPath, type) {
  var defaultData = [];
  var directoryPath = itemPath;
  if (type === "Image.Create.Post" || type === "Scene.Create.Post") {
    var separator = Math.max(itemPath.lastIndexOf("/"), itemPath.lastIndexOf("\\"));
    directoryPath = itemPath.substring(0, separator);
  }
  for (var i = 0; i < jsonData.length; i++) {
    var obj = jsonData[i];
    defaultData = addAllData(obj, itemPath, directoryPath, defaultData, null, null, null, false);
  }

  return defaultData;
}

function containsPath(paths, inputPath) {
  for (var p = 0; p < paths.length; p++) {
    var path = paths[p] + "";
    var captures = null;
    if (path.indexOf("regex:") === 0) {
      try {
        captures = new RegExp(path.substring(6), "i").exec(inputPath);
      } catch (error) {
        log.Error("[DefaultDataForPath]: Invalid path regex " + path + ": " + error);
      }
    } else if (stringContains(inputPath, path)) {
      captures = [];
    }
    if (captures) {
      log.Info("[DefaultDataForPath]: " + inputPath + " MATCH " + path);
      return captures;
    }
  }
  return null;
}

function resolveCaptures(value, captures) {
  if (!value) return value;
  return value.replace(/\$(\d+)/g, function (reference, index) {
    return index > 0 && index < captures.length && captures[index] !== undefined
      ? captures[index]
      : reference;
  });
}

function stringContains(value, searchFor) {
  var v = (value || "").toLowerCase();
  var v2 = searchFor;
  if (v2) {
    v2 = v2.toLowerCase();
  }
  return v.indexOf(v2) > -1;
}

function containsElem(items, elem) {
  for (var i = 0; i < items.length; i++) {
    var item = items[i].toLowerCase();
    if (item.equals(elem)) {
      return true;
    }
  }
  return false;
}

function setSceneData(sceneID, tagIDs, studioID, performerIds, organized) {
  var mutation =
    "\
mutation sceneUpdate($input: SceneUpdateInput!) {\
  sceneUpdate(input: $input) {\
    id\
  }\
}";

  var variables = {
    input: {
      id: sceneID,
      tag_ids: tagIDs,
      studio_id: studioID,
      performer_ids: performerIds,
      organized: organized ? true : null,
    },
  };

  gql.Do(mutation, variables);
}

function setImageData(sceneID, tagIDs, studioID, performerIds, organized) {
  var mutation =
    "\
mutation imageUpdate($input: ImageUpdateInput!) {\
    imageUpdate(input: $input) {\
    id\
  }\
}";

  var variables = {
    input: {
      id: sceneID,
      tag_ids: tagIDs,
      studio_id: studioID,
      performer_ids: performerIds,
      organized: organized ? true : null,
    },
  };

  gql.Do(mutation, variables);
}

function setGalleryData(sceneID, tagIDs, studioID, performerIds, organized) {
  var mutation =
    "\
mutation galleryUpdate($input: GalleryUpdateInput!) {\
    galleryUpdate(input: $input) {\
    id\
  }\
}";

  var variables = {
    input: {
      id: sceneID,
      tag_ids: tagIDs,
      studio_id: studioID,
      performer_ids: performerIds,
      organized: organized ? true : null,
    },
  };

  gql.Do(mutation, variables);
}

main();
