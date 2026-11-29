const { net, protocol } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

exports.registerScheme = () => protocol.registerSchemesAsPrivileged([{
  scheme: 'puzzler', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
}]);

exports.serveAssets = root => protocol.handle('puzzler', request => {
  const url = new URL(request.url);
  const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
  if (url.host !== 'local' || !file.startsWith(root + path.sep)) return new Response(null, { status: 404 });
  return net.fetch(pathToFileURL(file).href);
});
