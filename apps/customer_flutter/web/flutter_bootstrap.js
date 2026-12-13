// Starts the app inside <div id="app"> (see index.html) instead of the whole page,
// so on a computer it can be shown in a phone-sized frame.
{{flutter_js}}
{{flutter_build_config}}

_flutter.loader.load({
  onEntrypointLoaded: async (engineInitializer) => {
    const appRunner = await engineInitializer.initializeEngine({
      hostElement: document.querySelector("#app"),
    });
    await appRunner.runApp();
  },
});
