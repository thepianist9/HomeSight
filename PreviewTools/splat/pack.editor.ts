// Lens Studio editor script (run through ExecuteEditorCode with `path`): packs baked light-state frames into one
// multi-frame splat and exports it as a runtime bundle that PreviewTools/room/build.py injects into the preview room.
// args: {dir: folder with frame_00.ply..frame_15.ply}. Then: scene-graphql createPrefabFromSceneObject(id: so, destinationPath: "PreviewOnly/SplatLights.prefab")
// and IRuntimeBundleExporter.exportRuntimeBundle(prefab, folder); the bundle zip holds Content/scene.scn and the .gsaf.
const model = pluginSystem.findInterface(Editor.Model.IModel)
const am = model.project.assetManager
const dir = args.dir
const st = Editor.GaussianSplatting.createGsafImporterSettings(model.project.scene)
st.advancedSettings = true; st.bitsCenter = 16; st.bitsColor = 16; st.bitsRotation = 16; st.bitsScale = 16; st.minimumOpacity = 0
st.groupOfPictures = args.gop !== false; st.preserveOrder = true; st.keyFrameInterval = (args.key as number) || 16
const files = []
for (const i of ((args.frames as number[]) || [...Array(16).keys()])) files.push(new Editor.Path(dir + "/frame_" + (i < 10 ? "0" : "") + i + ".ply"))
const info = await Editor.GaussianSplatting.createGsafFromPlyFiles(files, new Editor.Path(dir + "/room_lights.gsaf"), st)

// Drop the previous import of this splat, then import, wrap in a prefab and export.
for (const x of am.assets.filter((a) => a.fileMeta && /^PreviewOnly\/(room_lights|SplatLights)/.test(String(a.fileMeta.sourcePath)))) am.remove(x.fileMeta.sourcePath)
const res = await am.importExternalFileAsync(new Editor.Path(dir + "/room_lights.gsaf"), new Editor.Path("PreviewOnly"), Editor.Model.ResultType.Auto)
const so = model.project.scene.createSceneObject("Preview Splat Room")
const v = so.addComponent("GaussianSplattingVisual") as any
v.asset = res.primary; v.autoPlay = false; v.activeFrame = 0
return { bps: info.bps, so: so.id.toString() }
