# Path Default Tags

https://discourse.stashapp.cc/t/default-data-for-path/1373

Define default tags/performers/studio for Scenes, Images, and Galleries by file path.
Big thanks to @WithoutPants - I based this entire script off of yours (markerTagToScene) and learned about Stash plugins during the process :)

## Requirements
- Stash

## Installation

- Download the whole folder 'defaultDataForPath' (defaultDataForPath.js, defaultDataForPath.yml, defaultDataForPath.ui.js)
- Place it in your **plugins** folder
- Reload plugins (Settings > Plugins), then reload the page so the settings editor loads
- Default Data For Path (1.2) should appear. 

## Usage

- This plugin will execute on Tasks->Scan. Any new file added to Stash will be created with the specified data if configured.
- To apply rules to existing items, reload plugins and run **Run on every non-organized file** from the Tasks page. It processes unorganized scenes, images, and galleries without changing their organized status.
- The task adds missing tags and performers, preserves an existing studio, and sets a studio only when one is absent. It skips items without a usable path, and logs individual failures so other items can continue. The creation settings also apply to this task.
- Task progress appears in Stash's task progress bar and in the log every 25 items. The initial total is a snapshot and may change if the library changes during the task.

## Configuration

- Go to Settings > Plugins > Default Data For Path, click **Edit** on **Configuration (JSON)** and paste/edit your JSON array in the multiline input. Refer to Examples.
- The configuration is stored in Stash's own config, not in the plugin folder, so it is kept when the plugin is updated.
- The value must be strict JSON: double quotes only, no trailing commas, no comments.
- If the setting is empty a warning is logged; if it is invalid JSON an error is logged. In both cases nothing is applied and the scan continues.
- **Create unknown studios**, **Create unknown performers**, and **Create unknown tags** are independent settings, all off by default. Enable a setting to create missing entries of that type when a rule matches. New entries are created with their configured names.
- When creation is enabled for a type, the plugin reuses a case-insensitive exact name or alias match, preferring a name match. Otherwise it creates a new entry even if a partial search match exists. When disabled, the existing first-search-result behavior is retained, and missing entries are logged and skipped.

### Regular expressions and capture groups

Paths normally use case-insensitive substring matching. Prefix a path with `regex:` to use a case-insensitive JavaScript regular expression instead. Expressions are evaluated against the original file or gallery path, so captured text keeps its original capitalization. Anchor expressions with `^` and use folder boundaries when appropriate.

#### Matching directories

By default, rules match the complete path provided by Stash. For images and scenes, that path includes a filename; for galleries, it is a directory path. Set `"matchDirectory": true` on a rule to remove the filename from image and scene paths before matching. Gallery paths are unchanged.

| Item | Default path matched | Path matched with `matchDirectory: true` |
| --- | --- | --- |
| Image | `Galleries\Studio\Beach\photo.jpg` | `Galleries\Studio\Beach` |
| Scene | `Galleries\Studio\Beach\video.mp4` | `Galleries\Studio\Beach` |
| Gallery | `Galleries\Studio\Beach` | `Galleries\Studio\Beach` |

This matters when matching folder depth. For example, a rule expecting `Galleries\Studio\Performer\Gallery` could mistake `Beach` for a performer and `photo.jpg` for a gallery. With `matchDirectory: true`, the filename is removed and the direct gallery path does not match that layout.

The option works with literal and regex paths. It applies only to the rule where it is set, not to its children; omitting it or setting it to `false` keeps the default behavior.

#### Using captures

In the matching rule's `studio`, `tags`, and `performers` values, `$1`, `$2`, etc. refer to that rule's capture groups. References with no matching group, including unmatched optional groups, are left unchanged. Capture groups from a parent cannot be referenced in children: each child must match its own expression to use its own captures. Existing parent defaults and literal paths continue to work as before.

If a rule has several paths, the first matching path determines its captures. Use the same number and order of capture groups in each path so the references mean the same thing regardless of which path matches; this is not enforced by the plugin. An invalid regex is logged and skipped.

For example, this assigns the Photoshoot tag under either Galleries folder. For paths arranged as `Galleries\Studio\Performer\Gallery`, it captures the studio as `$1` and the performer as `$2`:

```json
[
	{
		"name": "All Galleries",
		"paths": ["C:\\Stash\\Galleries", "D:\\Media\\Galleries"],
		"tags": ["Photoshoot"],
		"children": [
			{
				"name": "Studio and performer from folders",
				"matchDirectory": true,
				"paths": [
					"regex:^C:\\\\Stash\\\\Galleries\\\\([^\\\\]+)\\\\([^\\\\]+)\\\\[^\\\\]+(?:\\\\|$)",
					"regex:^D:\\\\Media\\\\Galleries\\\\([^\\\\]+)\\\\([^\\\\]+)\\\\[^\\\\]+(?:\\\\|$)"
				],
				"studio": "$1",
				"performers": ["$2"]
			}
		]
	}
]
```

JSON requires backslashes to be escaped, including the backslashes used by the regular expression. This rule matches only paths with at least three folders under Galleries and treats the first two as a studio and performer. It cannot determine whether a folder is actually a performer rather than a nested gallery. The resulting studio, performer, and tag must already exist in Stash unless their respective creation settings are enabled.

### Regular expressions and capture groups

Paths normally use case-insensitive substring matching. Prefix a path with `regex:` to use a case-insensitive JavaScript regular expression instead. Expressions are evaluated against the original file or gallery path, so captured text keeps its original capitalization. Anchor expressions with `^` and use folder boundaries when appropriate.

#### Matching directories

By default, rules match the complete path provided by Stash. For images and scenes, that path includes a filename; for galleries, it is a directory path. Set `"matchDirectory": true` on a rule to remove the filename from image and scene paths before matching. Gallery paths are unchanged.

| Item | Default path matched | Path matched with `matchDirectory: true` |
| --- | --- | --- |
| Image | `Galleries\Studio\Beach\photo.jpg` | `Galleries\Studio\Beach` |
| Scene | `Galleries\Studio\Beach\video.mp4` | `Galleries\Studio\Beach` |
| Gallery | `Galleries\Studio\Beach` | `Galleries\Studio\Beach` |

This matters when matching folder depth. For example, a rule expecting `Galleries\Studio\Performer\Gallery` could mistake `Beach` for a performer and `photo.jpg` for a gallery. With `matchDirectory: true`, the filename is removed and the direct gallery path does not match that layout.

The option works with literal and regex paths. It applies only to the rule where it is set, not to its children; omitting it or setting it to `false` keeps the default behavior.

#### Using captures

In the matching rule's `studio`, `tags`, and `performers` values, `$1`, `$2`, etc. refer to that rule's capture groups. References with no matching group, including unmatched optional groups, are left unchanged. Capture groups from a parent cannot be referenced in children: each child must match its own expression to use its own captures. Existing parent defaults and literal paths continue to work as before.

If a rule has several paths, the first matching path determines its captures. Use the same number and order of capture groups in each path so the references mean the same thing regardless of which path matches; this is not enforced by the plugin. An invalid regex is logged and skipped.

For example, this assigns the Photoshoot tag under either Galleries folder. For paths arranged as `Galleries\Studio\Performer\Gallery`, it captures the studio as `$1` and the performer as `$2`:

```json
[
	{
		"name": "All Galleries",
		"paths": ["C:\\Stash\\Galleries", "D:\\Media\\Galleries"],
		"tags": ["Photoshoot"],
		"children": [
			{
				"name": "Studio and performer from folders",
				"matchDirectory": true,
				"paths": [
					"regex:^C:\\\\Stash\\\\Galleries\\\\([^\\\\]+)\\\\([^\\\\]+)\\\\[^\\\\]+(?:\\\\|$)",
					"regex:^D:\\\\Media\\\\Galleries\\\\([^\\\\]+)\\\\([^\\\\]+)\\\\[^\\\\]+(?:\\\\|$)"
				],
				"studio": "$1",
				"performers": ["$2"]
			}
		]
	}
]
```

JSON requires backslashes to be escaped, including the backslashes used by the regular expression. This rule matches only paths with at least three folders under Galleries and treats the first two as a studio and performer. It cannot determine whether a folder is actually a performer rather than a nested gallery. The resulting studio, performer, and tag must already exist in Stash. Studio and performer lookups use the first Stash search result, which may not be an exact name match.

### Upgrading from 1.1 or earlier

- Versions up to 1.1 stored the config in the `jsonData` variable inside `defaultDataForPath.js`, which was overwritten on every update. Copy the array (from `[` to `]`) from your old file into the setting, converting it to strict JSON if needed (quote the keys, remove trailing commas).

## Notes
- Remember to escape backslashes in file paths (`\\`)!
- Scan hooks apply to newly created scenes, images, and galleries. Use the task above to apply defaults to existing unorganized items.
- Configured names are not automatically updated when entries are renamed in Stash. With creation disabled, missing entries are logged and skipped; other matching defaults can still be applied.
- If you misconfigure the plugin, the Task->Scan will complete and files will be created, but you can remove those files from Stash, fix the configuration, and try again.
- I recommend using VS Code but any text editor should do. I especially recommend an editor with collapse functionality as your config JSON grows.
- This requires a decent bit of manual effort and verbosity to configure, but only needs to be maintained after that. 
- This may slow down your Task->Scan. This script is probably sloppily written, I was not sober when I wrote it, and haven't looked much at it since it works ¯\\\_(ツ)_/¯ 

## Examples

> Here is a simple config Object. It defines data for any Scene/Image/Gallery found within the paths listed (it includes all subfolders). Matching files will be assigned Studio **'Brazzers'** and Tag **'Default_Data_For_Path_Tagged'** assuming that Studio and Tag exist in Stash and are spelled this way.
<br>**_'name'_** is optional and not used by the script. Feel free to include it for the purposes of organization.
<br>**_'paths'_** is optional and defines what file paths the current Object config should apply to. If it is not included, then no files will be matched to this config, unless **_'children'_** is used, in which case, those files in **_'children'_** will be matched to this config. See next example.
<br>**_'studio'_** is optional and defines a Studio to apply to file matches. The Studio must exist in Stash unless studio creation is enabled.
<br>**_'tags'_** is optional and defines Tags to apply to file matches. The Tags must exist in Stash unless tag creation is enabled.
```json
[
    {
        "name": "OPTIONAL NAME - NOT USED IN SCRIPT",
        "paths": [
            "C:\\Users\\UserName\\Desktop\\NOTPORN\\Brazzers",
            "D:\\SecretStorage\\Porn\\Brazzers"
        ],
        "studio": "Brazzers",
        "tags": [
            "Default_Data_For_Path_Tagged"
        ]
    }
]
```

> This config introduces a new concept. Note the _'Instagram Root'_ config object has no paths. It defines a studio and then children. This means all child config object of this will recieve the Studio _'Instagram'_ (it will overwrite any child config object studio definitions if different). You may also specify Performers and Tags in this way, those will be appended to child config objects definitions. See the _'Celebrities_' config object is used in a similar way to add the tag _'PERFORMER - Celebrity_' to its underlying children (which also recieve the _Instagram_ studio as it is their ancestor). It saves you from having to add the tag to each config object seperately and allows for more logical config groupings to be created. 

> If you also add a **_'paths'_** value to _'Instagram Root'_, then the data specified on _'Instagram Root'_ config object will be applied to files in that path as well. Data from children will not be carried over. For example, _'PornHub Root'_ applies studio PornHub to all files in **_"C:\\Users\\UserName\\Desktop\\Pornhub"_**, and has children objects with more specific config. Instagram Root does not have such a paths specification. So a file in path **_"C:\\Users\\UserName\\Desktop\\Pornhub\\SweetBunny"_** will have Studio PornHub added while a file in **_"C:\\Users\\UserName\\Desktop\\Instagram\\Kylie Jenner"_** will not have Studio Instagram added.

> So say a file is scanned that has file path **_"C:\\Users\\UserName\\Desktop\\Instagram\\alexisfawx\\video1.mp4"_**. The data added will be:
<br /> **Studio:** _Instagram_ - because the "Alexis Fawx" Config object is a descendant of the Instagram config object, and the scanned file matches "Alexis Fawx" Config object paths.
<br /> **Tag:** _ORGANIZED - Unorganized_ - because the scanned file matches "Default Tag - Matches all scanned files" Config object paths.
<br /> **Tag:** _PERFORMER - Pornstar_ - because the "Alexis Fawx" Config object is a child of the Pornstars config object, and the scanned file matches "Alexis Fawx" Config object paths.
<br /> **Tag:** _PERFORMER - Caucasian_ - beacause the scanned file matches "Alexis Fawx" Config object paths.
<br /> **Tag:** _PERFORMER - Fake Tits_ - beacause the scanned file matches "Alexis Fawx" Config object paths.
<br /> **Performer:** _Alexis Fawx_ - beacause the scanned file matches "Alexis Fawx" Config object paths.
<br />

```
[
	{
		"name": "Default Tag - Matches all scanned files",
		"paths": [
			""
		],
		"tags": [
			"ORGANIZED - Unorganized"
		]
	},
    	{
		"name": "Instagram Root",
        	"studio": "Instagram",
		"children": [
			{
				"name": "Celebrities",
				"tags": [
					"PERFORMER - Celebrity"
				],
				"children": [
					{
						"name": "Kim Kardashian",
						"paths": [
							"C:\\Users\\UserName\\Desktop\\Instagram\\kimkardashian"
						],
						"performers": [
							"Kim Kardashian"
						],
						"tags": [
							"PERFORMER - Armenian",
							"PERFORMER - Big Ass"
						]
					},
					{
						"name": "Katy Perry",
						"paths": [
							"C:\\Users\\UserName\\Desktop\\Instagram\\katyperry"
						],
						"performers": [
							"Katy Perry"
						],
						"tags": [
							"PERFORMER - Caucasian",
							"PERFORMER - Big Tits"
						]
					}
				]
			},
			{
				"name": "Pornstars",
				"tags": [
					"PERFORMER - Pornstar"
				],
				"children": [
					{
						"name": "Alexis Fawx",
						"paths": [
							"C:\\Users\\UserName\\Desktop\\Instagram\\alexisfawx"
						],
						"performers": [
							"Alexis Fawx"
						],
						"tags": [
							"PERFORMER - Caucasian",
							"PERFORMER - Fake Tits"
						]
					}
				]
			}
		]
	},
	{
		"name": "PornHub Root",
		"paths": [
			"C:\\Users\\UserName\\Desktop\\PornHub"
		],
		"studio": "PornHub",
		"children": [
			(etc...)
		]
	}
]
```
