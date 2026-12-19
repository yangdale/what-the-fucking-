module.exports = {
  webpack: (config) => {
    config.resolve.alias.canvas = false; // pdf.js 在瀏覽器不需要 canvas 套件
    return config;
  },
};
